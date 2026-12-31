import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { onRequestPost as supabaseProxyPost } from '../functions/api/supabase.js';
import { onRequestGet as imageProxyGet } from '../functions/api/image-proxy.js';
import worker from '../worker.js';
import {
  extractPfpStoragePath,
  normalizePfpUrlForCompare,
  isMatchingPfpUrl,
  createPfpManager
} from '../pfp-manager.js';

const ROOT = process.cwd();

function makeFakeJwt(payload) {
  const b64 = (obj) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/=+$/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`;
}

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadAppIdentityHelpers() {
  const src = read('app.js');
  const start = src.indexOf('function decodeJwtPayload(');
  const end = src.indexOf('function readScopedProfile(');
  assert.ok(start >= 0 && end > start, 'Expected JWT identity helpers in app.js');
  const snippet = src.slice(start, end);
  const ctx = { atob: globalThis.atob, console };
  vm.createContext(ctx);
  vm.runInContext(
    `${snippet}\nthis.decodeJwtPayload = decodeJwtPayload; this.decodeJwtSub = decodeJwtSub; this.validateSessionIdentity = validateSessionIdentity;`,
    ctx
  );
  return ctx;
}

test('Cloudflare Pages /api/supabase handles null-body statuses (204, 205, 304, HEAD) without crashing', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const status of [204, 205, 304]) {
      globalThis.fetch = async () =>
        new Response(null, {
          status,
          headers: { 'content-range': '0-0/1' }
        });
      const req = new Request('https://example.com/api/supabase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: '/rest/v1/profiles?id=eq.user-1',
          method: 'PATCH',
          accessToken: 'tok',
          prefer: 'return=minimal',
          body: { avatar_url: 'https://proj.supabase.co/storage/v1/object/public/profile-pictures/user-1/a.webp' }
        })
      });
      const resp = await supabaseProxyPost({
        request: req,
        env: { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'anon' }
      });
      assert.equal(resp.status, status);
      assert.equal(resp.body, null);
      assert.equal(resp.headers.get('Content-Range'), '0-0/1');
      assert.equal(resp.headers.get('Content-Type'), null);
    }

    globalThis.fetch = async () =>
      new Response(JSON.stringify([{ id: 'user-1', username: 'akira' }]), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      });
    const okReq = new Request('https://example.com/api/supabase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '/rest/v1/profiles?id=eq.user-1', method: 'GET', accessToken: 'tok' })
    });
    const okResp = await supabaseProxyPost({
      request: okReq,
      env: { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'anon' }
    });
    assert.equal(okResp.status, 200);
    assert.match(okResp.headers.get('Content-Type') || '', /application\/json/i);
    assert.deepEqual(await okResp.json(), [{ id: 'user-1', username: 'akira' }]);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Cloudflare Worker /api/supabase handles 204/205/304 and HEAD without crashing', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const status of [204, 205, 304]) {
      globalThis.fetch = async () =>
        new Response(null, { status, headers: { 'content-range': '*/0' } });
      const req = new Request('https://example.com/api/supabase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: '/rest/v1/user_pfps?id=eq.p1',
          method: 'DELETE',
          accessToken: 'tok'
        })
      });
      const resp = await worker.fetch(req, {
        SUPABASE_URL: 'https://proj.supabase.co',
        SUPABASE_ANON_KEY: 'anon'
      });
      assert.equal(resp.status, status);
      assert.equal(resp.body, null);
      assert.equal(resp.headers.get('Content-Range'), '*/0');
    }

    globalThis.fetch = async () =>
      new Response(null, { status: 200, headers: { 'content-range': '0-0/1' } });
    const headReq = new Request('https://example.com/api/supabase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '/rest/v1/profiles', method: 'HEAD', accessToken: 'tok' })
    });
    const headResp = await worker.fetch(headReq, {
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_ANON_KEY: 'anon'
    });
    assert.equal(headResp.status, 200);
    assert.equal(headResp.body, null);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Both supabase proxies explicitly guard status 101, 204, 205, and 304', () => {
  for (const file of ['functions/api/supabase.js', 'worker.js']) {
    const src = read(file);
    assert.match(src, /upstream\.status === 101/);
    assert.match(src, /upstream\.status === 204/);
    assert.match(src, /upstream\.status === 205/);
    assert.match(src, /upstream\.status === 304/);
    assert.doesNotMatch(src, /JSON\.stringify\(\{\s*ok:\s*true/);
  }
});

test('Image proxies allow supabase.co storage assets with nosniff and stale-while-revalidate', async () => {
  const origFetch = globalThis.fetch;
  try {
    const fakeWebp = new Uint8Array([82, 73, 70, 70, 12, 0, 0, 0, 87, 69, 66, 80]);
    globalThis.fetch = async () =>
      new Response(fakeWebp, {
        status: 200,
        headers: { 'content-type': 'image/webp' }
      });

    const target = encodeURIComponent(
      'https://proj.supabase.co/storage/v1/object/public/profile-pictures/uuid-a/pfp.webp'
    );
    const pagesResp = await imageProxyGet({
      request: new Request(`https://example.com/api/image-proxy?url=${target}`)
    });
    assert.equal(pagesResp.status, 200);
    assert.equal(pagesResp.headers.get('Content-Type'), 'image/webp');
    assert.equal(pagesResp.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.match(pagesResp.headers.get('Cache-Control') || '', /stale-while-revalidate=86400/);

    const workerResp = await worker.fetch(
      new Request(`https://example.com/api/image-proxy?url=${target}`),
      {}
    );
    assert.equal(workerResp.status, 200);
    assert.equal(workerResp.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.match(workerResp.headers.get('Cache-Control') || '', /stale-while-revalidate=86400/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('PFP URL canonicalization matches across query strings & encoding, rejects different users/files', () => {
  const u1 = 'https://proj.supabase.co/storage/v1/object/public/profile-pictures/user-1/avatar%201.webp?v=123';
  const u2 = 'https://proj.supabase.co/storage/v1/object/public/profile-pictures/user-1/avatar 1.webp?token=xyz';
  const uOtherFile = 'https://proj.supabase.co/storage/v1/object/public/profile-pictures/user-1/avatar-2.webp';
  const uOtherUser = 'https://proj.supabase.co/storage/v1/object/public/profile-pictures/user-2/avatar%201.webp';

  assert.equal(extractPfpStoragePath(u1), 'user-1/avatar 1.webp');
  assert.equal(normalizePfpUrlForCompare(u1), normalizePfpUrlForCompare(u2));
  assert.equal(isMatchingPfpUrl(u1, u2), true);
  assert.equal(isMatchingPfpUrl(u1, uOtherFile), false);
  assert.equal(isMatchingPfpUrl(u1, uOtherUser), false);
});

test('createPfpManager hides Restore for current PFP and invalidates state across account switches', async () => {
  const origFetch = globalThis.fetch;
  const origDoc = globalThis.document;
  try {
    globalThis.document = undefined;
    let activeUser = '11111111-1111-1111-1111-111111111111';
    const currentUrl =
      'https://proj.supabase.co/storage/v1/object/public/profile-pictures/11111111-1111-1111-1111-111111111111/cur.webp';
    const oldUrl =
      'https://proj.supabase.co/storage/v1/object/public/profile-pictures/11111111-1111-1111-1111-111111111111/old.webp';
    const leakedOtherUserUrl =
      'https://proj.supabase.co/storage/v1/object/public/profile-pictures/99999999-9999-9999-9999-999999999999/other.webp';

    globalThis.fetch = async (url) => {
      if (String(url).includes('/rest/v1/user_pfps')) {
        return new Response(
          JSON.stringify([
            { id: 'pfp-cur', user_id: activeUser, public_url: currentUrl, is_current: true, storage_path: `${activeUser}/cur.webp`, created_at: '2026-12-30T10:00:00Z' },
            { id: 'pfp-old', user_id: activeUser, public_url: oldUrl, is_current: false, storage_path: `${activeUser}/old.webp`, created_at: '2026-12-29T10:00:00Z' },
            { id: 'pfp-leak', user_id: '99999999-9999-9999-9999-999999999999', public_url: leakedOtherUserUrl, is_current: false, storage_path: '99999999-9999-9999-9999-999999999999/other.webp', created_at: '2026-12-28T10:00:00Z' }
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (String(url).includes('/functions/v1/manage-pfp')) {
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const mgr = createPfpManager({
      getSession: () => ({ userId: activeUser, accessToken: makeFakeJwt({ sub: activeUser, exp: 4102444800 }) }),
      getVaultBaseUrl: () => 'https://proj.supabase.co',
      getVaultPublicKey: () => 'anon',
      getCurrentAvatarUrl: () => `${currentUrl}?cachebust=999`,
      onAvatarUrlChanged: () => {},
      onStateChange: () => {},
      showToast: () => {}
    });

    await mgr.loadHistory({ force: true });
    const html = mgr.renderSectionHtml();
    const restoreBtns = html.match(/data-pfp-restore="[^"]+"/g) || [];
    assert.deepEqual(restoreBtns, ['data-pfp-restore="pfp-old"'], 'Only non-current own saved PFP should show Restore button');
    assert.doesNotMatch(html, /pfp-leak/, 'Rows belonging to another user_id must never render');
    assert.match(html, /Current/);

    // Switching user clears history cache immediately
    activeUser = '22222222-2222-2222-2222-222222222222';
    mgr.invalidateCache();
    const switchedHtml = mgr.renderSectionHtml();
    assert.doesNotMatch(switchedHtml, /pfp-cur/);
    assert.doesNotMatch(switchedHtml, /pfp-old/);

    // Stale in-flight loadHistory from User B must not overwrite after switching to User C
    let resolveDelayed;
    globalThis.fetch = async (url) => {
      if (String(url).includes('/rest/v1/user_pfps')) {
        return await new Promise((resolve) => { resolveDelayed = resolve; });
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const pendingLoad = mgr.loadHistory({ force: true });
    activeUser = '33333333-3333-3333-3333-333333333333';
    mgr.invalidateCache();
    resolveDelayed(
      new Response(
        JSON.stringify([
          { id: 'pfp-stale-b', user_id: '22222222-2222-2222-2222-222222222222', public_url: oldUrl, is_current: true, storage_path: '22222222-2222-2222-2222-222222222222/stale.webp', created_at: '2026-12-30T10:00:00Z' }
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    await pendingLoad;
    assert.doesNotMatch(mgr.renderSectionHtml(), /pfp-stale-b/, 'Stale in-flight history response must be ignored');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.document = origDoc;
  }
});

test('app.js JWT identity validation rejects missing/mismatched sub claims', () => {
  const { decodeJwtSub, validateSessionIdentity } = loadAppIdentityHelpers();
  const uidA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const uidB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const jwtA = makeFakeJwt({ sub: uidA, exp: 4102444800 });
  const jwtB = makeFakeJwt({ sub: uidB, exp: 4102444800 });
  const jwtNoSub = makeFakeJwt({ exp: 4102444800 });

  assert.equal(decodeJwtSub(jwtA), uidA);
  assert.equal(decodeJwtSub(jwtNoSub), '');

  const ok = validateSessionIdentity({ userId: uidA, accessToken: jwtA });
  assert.equal(ok.userId, uidA);

  assert.equal(validateSessionIdentity({ userId: uidA, accessToken: jwtB }), null);
  assert.equal(validateSessionIdentity({ userId: uidA, accessToken: jwtNoSub }), null);
  assert.equal(validateSessionIdentity({ userId: '', accessToken: jwtA }), null);
});

test('app.js, feed-chat.js, messages.js, and SQL migration enforce strict isolation invariants', () => {
  const appSrc = read('app.js');
  assert.doesNotMatch(appSrc, /prof\.find\(\(row\) => !row\.id \|\| row\.id === activeUserId\) \|\| prof\[0\]/);
  assert.doesNotMatch(appSrc, /select=[^`'"\n]*\bis_admin\b/, 'public.profiles does not have an is_admin column');
  assert.match(appSrc, /const p = prof\.find\(\(row\) => row && row\.id === activeUserId\);/);
  assert.match(appSrc, /if \(requestEpoch !== activeAuthEpoch \|\| !state\.session \|\| state\.session\.userId !== activeUserId\) return;/);
  assert.match(appSrc, /if \(state\.profile\?\.userId && String\(state\.profile\.userId\) !== String\(ownerId\)\)/);
  assert.match(appSrc, /const candidateSub = decodeJwtSub\(candidateAccess\);\s*if \(!candidateSub \|\| candidateSub !== state\.session\.userId\) return false;/);
  assert.match(appSrc, /saveSession\(nextSession, \{ skipPersist: true \}\)/);
  assert.match(appSrc, /buildUserCloudWatermark\(normRows, homeRows, colRows, prof, activeUserId\)/);
  assert.match(appSrc, /supabaseRequest\('\/auth\/v1\/user', 'PUT', \{ data: \{ username: u \} \}\)/);

  const feedChatSrc = read('feed-chat.js');
  assert.match(feedChatSrc, /profileCache\.clear\(\)/);
  assert.match(feedChatSrc, /rows\.find\(\(row\) => row && row\.id === uid\)/);

  const messagesSrc = read('messages.js');
  assert.match(messagesSrc, /profileCache\.clear\(\)/);
  assert.match(messagesSrc, /state\.unreadInitialized = false/);

  const sqlSrc = read('supabase/migrations/20261235_fix_profile_identity_and_pfp_rls.sql');
  assert.match(sqlSrc, /resolve_login_email/);
  assert.match(sqlSrc, /auth\.uid\(\) = id/);
  assert.match(sqlSrc, /storage\.foldername\(name\)\)\[1\]/);
  assert.match(sqlSrc, /DROP POLICY IF EXISTS profiles_select_policy ON public\.profiles;/);
  assert.match(sqlSrc, /profiles_readable_by_authenticated_users/);
  assert.match(sqlSrc, /Backfilled % profile avatar_url row\(s\)/);
  assert.doesNotMatch(sqlSrc, /\bDROP TABLE\b|\bDELETE FROM\b|\bTRUNCATE\b/i);

  assert.match(appSrc, /shouldPreferImageProxy/);
  assert.match(appSrc, /opacity:\$\{hasImg \? '0' : '1'\}/);
  assert.match(messagesSrc, /table: 'profiles'/);
  assert.match(messagesSrc, /handleRealtimeProfileUpdate/);
  assert.match(messagesSrc, /syncOwnCustomization\(patch\)/);

  const feedSrc = read('feed.js');
  assert.match(feedSrc, /dmCtrl\.syncOwnCustomization/);

  const pfpSrc = read('pfp-manager.js');
  assert.match(pfpSrc, /export function shouldPreferImageProxy/);
  assert.match(pfpSrc, /Could not update your profile avatar record/);

  const swSrc = read('sw.js');
  assert.match(swSrc, /PFP_CACHE_NAME/);
  assert.match(swSrc, /profile\[_-\]pictures/);
});
