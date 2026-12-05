import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  classifyReelGestureZone,
  createReelGestureRecognizer,
  applyPlayerPlaybackRate,
  buildCleanYouTubePlayerVars
} from '../feed-reels.js';
import {
  isValidUuid,
  buildLightweightReelSharePayload,
  resolveMessageReelView
} from '../feed-chat.js';

const RECT = { left: 0, width: 360, top: 0, height: 640 };

function createFakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, runAt: now + ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(ms) {
      now += ms;
      for (const [id, t] of Array.from(timers.entries())) {
        if (t.runAt <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    }
  };
}

test('1. Single tap in center triggers Play/Pause toggle and never activates 2x speed', () => {
  const clock = createFakeClock();
  const events = [];
  const rec = createReelGestureRecognizer({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onSingleTap: (zone) => events.push(['tap', zone]),
    onSpeedStart: (zone) => events.push(['speed_start', zone]),
    onSpeedEnd: (reason) => events.push(['speed_end', reason])
  });

  rec.onPointerDown({ pointerId: 1, pointerType: 'touch', clientX: 180, clientY: 320, rect: RECT });
  clock.advance(400); // Even holding in center does NOT activate 2x
  rec.onPointerUp({ pointerId: 1 });

  assert.deepEqual(events, [['tap', 'center']]);
});

test('2. Long-press on RIGHT side activates 2x speed and release restores 1x without toggling pause', () => {
  const clock = createFakeClock();
  const events = [];
  const rec = createReelGestureRecognizer({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onSingleTap: (zone) => events.push(['tap', zone]),
    onSpeedStart: (zone) => events.push(['speed_start', zone]),
    onSpeedEnd: (reason) => events.push(['speed_end', reason])
  });

  assert.equal(classifyReelGestureZone(310, RECT), 'right');
  rec.onPointerDown({ pointerId: 2, pointerType: 'touch', clientX: 310, clientY: 300, rect: RECT });
  clock.advance(200);
  assert.deepEqual(events, []); // Not yet long-press
  clock.advance(100);
  assert.deepEqual(events, [['speed_start', 'right']]);
  assert.equal(rec.isSpeedActive(), true);

  rec.onPointerUp({ pointerId: 2 });
  assert.equal(rec.isSpeedActive(), false);
  assert.deepEqual(events, [
    ['speed_start', 'right'],
    ['speed_end', 'release']
  ]);
});

test('3. Long-press on LEFT side activates 2x speed and release restores 1x (mouse & touch)', () => {
  const clock = createFakeClock();
  const events = [];
  const rec = createReelGestureRecognizer({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onSingleTap: (zone) => events.push(['tap', zone]),
    onSpeedStart: (zone) => events.push(['speed_start', zone]),
    onSpeedEnd: (reason) => events.push(['speed_end', reason])
  });

  assert.equal(classifyReelGestureZone(40, RECT), 'left');
  rec.onPointerDown({ pointerId: 3, pointerType: 'mouse', button: 0, clientX: 40, clientY: 280, rect: RECT });
  clock.advance(290);
  assert.deepEqual(events, [['speed_start', 'left']]);
  rec.onPointerUp({ pointerId: 3 });
  assert.deepEqual(events, [
    ['speed_start', 'left'],
    ['speed_end', 'release']
  ]);

  // Right-click mouse button is ignored
  rec.onPointerDown({ pointerId: 4, pointerType: 'mouse', button: 2, clientX: 40, clientY: 280, rect: RECT });
  clock.advance(350);
  rec.onPointerUp({ pointerId: 4 });
  assert.equal(events.length, 2);
});

test('4. Short tap on left/right edge does not accidentally trigger 2x speed', () => {
  const clock = createFakeClock();
  const events = [];
  const rec = createReelGestureRecognizer({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onSingleTap: (zone) => events.push(['tap', zone]),
    onSpeedStart: (zone) => events.push(['speed_start', zone]),
    onSpeedEnd: (reason) => events.push(['speed_end', reason])
  });

  rec.onPointerDown({ pointerId: 5, pointerType: 'touch', clientX: 330, clientY: 300, rect: RECT });
  clock.advance(110);
  rec.onPointerUp({ pointerId: 5 });
  clock.advance(400);

  assert.deepEqual(events, [['tap', 'right']]);
});

test('5. Vertical swipe scroll cancels long-press cleanly with zero gesture conflicts', () => {
  const clock = createFakeClock();
  const events = [];
  const rec = createReelGestureRecognizer({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onSingleTap: (zone) => events.push(['tap', zone]),
    onSpeedStart: (zone) => events.push(['speed_start', zone]),
    onSpeedEnd: (reason) => events.push(['speed_end', reason])
  });

  // Swipe up before long-press fires -> neither tap nor 2x speed triggers
  rec.onPointerDown({ pointerId: 6, pointerType: 'touch', clientX: 300, clientY: 400, rect: RECT });
  clock.advance(60);
  rec.onPointerMove({ pointerId: 6, clientX: 300, clientY: 360 });
  clock.advance(300);
  rec.onPointerUp({ pointerId: 6 });
  assert.deepEqual(events, []);

  // Scrolling vertically AFTER 2x started immediately restores 1x
  rec.onPointerDown({ pointerId: 7, pointerType: 'touch', clientX: 300, clientY: 400, rect: RECT });
  clock.advance(300);
  rec.onPointerMove({ pointerId: 7, clientX: 300, clientY: 370 });
  rec.onPointerUp({ pointerId: 7 });
  assert.deepEqual(events, [
    ['speed_start', 'right'],
    ['speed_end', 'scroll']
  ]);
});

test('6. Official YouTube playbackRate & HTML5 video fallback handle supported and unsupported sources gracefully', () => {
  const calls = [];
  const ytPlayer = {
    getAvailablePlaybackRates: () => [0.5, 1, 1.5, 2],
    setPlaybackRate: (r) => calls.push(r)
  };
  assert.deepEqual(applyPlayerPlaybackRate(ytPlayer, 2), { applied: true, rate: 2, supported: true });
  assert.deepEqual(applyPlayerPlaybackRate(ytPlayer, 1), { applied: true, rate: 1, supported: true });
  assert.deepEqual(calls, [2, 1]);

  // Capped source (max 1.5x)
  const cappedCalls = [];
  const cappedPlayer = {
    getAvailablePlaybackRates: () => [0.5, 1, 1.5],
    setPlaybackRate: (r) => cappedCalls.push(r)
  };
  assert.deepEqual(applyPlayerPlaybackRate(cappedPlayer, 2), { applied: true, rate: 1.5, supported: true });
  assert.deepEqual(cappedCalls, [1.5]);

  // Unsupported source (only 1x) does not throw or break playback
  const fixedPlayer = {
    getAvailablePlaybackRates: () => [1],
    setPlaybackRate: () => { throw new Error('should not call'); }
  };
  assert.deepEqual(applyPlayerPlaybackRate(fixedPlayer, 2), { applied: false, rate: 1, supported: false });

  // Direct HTML5 <video> element support
  const fakeVideo = { playbackRate: 1 };
  assert.deepEqual(applyPlayerPlaybackRate(null, 2, fakeVideo), { applied: true, rate: 2, supported: true });
  assert.equal(fakeVideo.playbackRate, 2);
  assert.deepEqual(applyPlayerPlaybackRate(null, 1, fakeVideo), { applied: true, rate: 1, supported: true });
  assert.equal(fakeVideo.playbackRate, 1);
});

test('7. Minimal Reels UI removes Previous, Next, permanent Play/Pause buttons and recommended section', () => {
  const reelsSrc = fs.readFileSync(new URL('../feed-reels.js', import.meta.url), 'utf8');
  const cssSrc = fs.readFileSync(new URL('../feed.css', import.meta.url), 'utf8');

  assert.equal(reelsSrc.includes('au-reel-nav-rail'), false, 'Previous/Next nav rail must be removed');
  assert.equal(reelsSrc.includes('data-reel-action="prev"'), false, 'Previous button must be removed');
  assert.equal(reelsSrc.includes('data-reel-action="next"'), false, 'Next button must be removed');
  assert.equal(reelsSrc.includes('au-reel-play-control'), false, 'Permanent Play/Pause button must be removed');
  assert.equal(cssSrc.includes('.au-reel-nav-rail'), false, 'Nav rail CSS must be removed');
  assert.equal(cssSrc.includes('.au-reel-play-control'), false, 'Permanent play button CSS must be removed');

  // Transient feedback, 2x Speed badge, Back to Chat pill & Anime Universe bottom nav are present
  assert.equal(reelsSrc.includes('au-reel-gesture-feedback'), true);
  assert.equal(reelsSrc.includes('au-reel-speed-badge'), true);
  assert.equal(reelsSrc.includes('au-reel-back-chat-btn'), true);
  assert.equal(reelsSrc.includes('au-reel-bottom-nav-pill'), true);
});

test('8. Database-efficient chat sharing sends ONLY lightweight reel_id + message_type=reel with zero duplicated data', () => {
  const canonicalId = 'a1b2c3d4-e5f6-4789-abcd-1234567890ef';
  assert.equal(isValidUuid(canonicalId), true);
  assert.equal(isValidUuid('not-a-uuid'), false);

  const payload = buildLightweightReelSharePayload({
    content: 'Check out this edit!',
    reel: {
      id: canonicalId,
      youtube_id: 'dQw4w9WgXcQ',
      title: 'Gojo vs Sukuna AMV 4K',
      channel_title: 'AnimeEdits',
      thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      embed_url: 'https://www.youtube.com/embed/dQw4w9WgXcQ'
    },
    clientNonce: 'nonce12345678'
  });

  assert.equal(payload.p_message_type, 'reel');
  assert.equal(payload.p_reel_id, canonicalId);
  assert.equal(payload.p_shared_reel, null, 'Must NOT duplicate reel metadata/URLs/thumbnails in chat message payload');
  assert.equal(payload.p_content, 'Check out this edit!');
  assert.equal(JSON.stringify(payload).includes('hqdefault.jpg'), false);
  assert.equal(JSON.stringify(payload).includes('youtube.com/embed'), false);
});

test('9. Deleted or unavailable original reels resolve cleanly to Reel unavailable fallback state', () => {
  // Original reel deleted -> ON DELETE SET NULL -> reel_id: null, message_type: 'reel', shared_reel: { unavailable: true }
  const deletedRef = resolveMessageReelView({
    id: 'msg-1',
    message_type: 'reel',
    reel_id: null,
    shared_reel: { unavailable: true, reel_id: null },
    deleted_at: null
  });
  assert.deepEqual(deletedRef, { unavailable: true, reel_id: null });

  // Raw realtime row with message_type='reel' and null reel_id
  const rawNullRef = resolveMessageReelView({
    id: 'msg-2',
    message_type: 'reel',
    reel_id: null,
    shared_reel: null,
    deleted_at: null
  });
  assert.deepEqual(rawNullRef, { unavailable: true, reel_id: null });

  // Valid joined reel row
  const validRef = resolveMessageReelView({
    id: 'msg-3',
    message_type: 'reel',
    reel_id: 'a1b2c3d4-e5f6-4789-abcd-1234567890ef',
    shared_reel: {
      youtube_id: 'dQw4w9WgXcQ',
      title: 'JJK Edit',
      channel_title: 'AMVStudio',
      unavailable: false
    },
    deleted_at: null
  });
  assert.equal(validRef.unavailable, false);
  assert.equal(validRef.youtube_id, 'dQw4w9WgXcQ');
  assert.equal(validRef.reel_id, 'a1b2c3d4-e5f6-4789-abcd-1234567890ef');
});

test('10. SQL migration enforces lightweight FK reel_id, shared_reel=NULL on insert, and feed_reels JOIN on read', () => {
  const sql = fs.readFileSync(
    new URL('../supabase/migrations/20261207_lightweight_reel_chat_sharing.sql', import.meta.url),
    'utf8'
  );
  assert.equal(sql.includes('ADD COLUMN IF NOT EXISTS message_type TEXT NOT NULL DEFAULT \'text\''), true);
  assert.equal(sql.includes('ADD COLUMN IF NOT EXISTS reel_id UUID REFERENCES public.feed_reels(id) ON DELETE SET NULL'), true);
  assert.equal(sql.includes('LEFT JOIN public.feed_reels fr ON fr.id = t.reel_id'), true);
  assert.equal(sql.includes('build_feed_chat_reel_payload'), true);
  assert.equal(sql.includes('v_resolved_reel_id,'), true);
  assert.equal(sql.includes('NULL,\n        v_mentions_json,'), true, 'New chat messages must insert shared_reel = NULL');
});

test('11. Chat scroll preservation & Back to Chat return context are wired across feed.js and feed-chat.js', () => {
  const feedSrc = fs.readFileSync(new URL('../feed.js', import.meta.url), 'utf8');
  const chatSrc = fs.readFileSync(new URL('../feed-chat.js', import.meta.url), 'utf8');

  assert.equal(feedSrc.includes('preserveScroll: true'), true);
  assert.equal(feedSrc.includes('keepReturnContext: true'), true);
  assert.equal(chatSrc.includes('state.savedScrollTop = scroller.scrollTop;'), true);
  assert.equal(chatSrc.includes('scroller.scrollTop = state.savedScrollTop;'), true);
  assert.equal(chatSrc.includes('data-reel-unavailable="1"'), true);
});

test('12. YouTube playerVars omit playlist & loop so YouTube |< || >| playlist HUD never appears', () => {
  const vars = buildCleanYouTubePlayerVars(1, 'https://animeuniverse.app');
  assert.equal('playlist' in vars, false, 'playlist param must be omitted to prevent YouTube |< || >| controls');
  assert.equal('loop' in vars, false, 'loop param must be omitted (handled via YT ended event instead)');
  assert.equal(vars.controls, 0);
  assert.equal(vars.playsinline, 1);
  assert.equal(vars.disablekb, 1);
  assert.equal(vars.fs, 0);
  assert.equal(vars.rel, 0);
  assert.equal(vars.autoplay, 1);
  assert.equal(vars.origin, 'https://animeuniverse.app');
});

test('13. Poster shields YouTube iframe above media stage (z-index 4 > 3) during scroll/pause and uses two-phase opening-segment preloading', () => {
  const reelsSrc = fs.readFileSync(new URL('../feed-reels.js', import.meta.url), 'utf8');
  const cssSrc = fs.readFileSync(new URL('../feed.css', import.meta.url), 'utf8');

  const posterMatch = cssSrc.match(/\.au-reel-poster-img\s*\{[^}]*z-index:\s*(\d+)/);
  const stageMatch = cssSrc.match(/\.au-reel-media-stage\s*\{[^}]*z-index:\s*(\d+)/);
  assert.ok(posterMatch && stageMatch, 'Both poster and media stage z-index must be declared');
  assert.ok(
    Number(posterMatch[1]) > Number(stageMatch[1]),
    `Poster z-index (${posterMatch[1]}) must be > media-stage z-index (${stageMatch[1]}) to hide YouTube pause/scroll HUD`
  );

  assert.equal(reelsSrc.includes('isScrolling'), true, 'Scroll shielding state must exist');
  assert.equal(reelsSrc.includes('videoFrameVisible'), true, 'Delayed frame reveal must exist');
  assert.equal(reelsSrc.includes('allowPlayerPreload'), true, 'Two-phase preloading must gate background iframes until active video plays');
  assert.equal(reelsSrc.includes('warmHoldTimer'), true, 'Opening-segment warm-buffering hold timer must exist');
});

test('14. Professional Share Sheet is strictly reel-only (zero text input / caption) and sends empty text', () => {
  const feedSrc = fs.readFileSync(new URL('../feed.js', import.meta.url), 'utf8');
  const chatSrc = fs.readFileSync(new URL('../feed-chat.js', import.meta.url), 'utf8');

  assert.equal(feedSrc.includes('au-share-caption-input'), false, 'Share Sheet must not contain caption textarea');
  assert.equal(feedSrc.includes('<textarea'), false, 'Share Sheet must have zero textarea elements');
  assert.equal(feedSrc.includes('shareCaption'), false, 'Share Sheet must not track caption text');
  assert.equal(feedSrc.includes('au-share-send-pill'), true, 'Share Sheet must have sleek Send pill');
  assert.equal(feedSrc.includes('shareCtrl.shareReelToChat(shareDraftReel)') || feedSrc.includes('chatCtrl.shareReelToChat(shareDraftReel)'), true);
  assert.equal(chatSrc.includes("return sendMessage({ text: '', sharedReel });"), true, 'shareReelToChat must enforce reel-only empty text');
});

test('15. Shared reels inside Feed Chat render as sleek standalone vertical media cards without text clutter', () => {
  const chatSrc = fs.readFileSync(new URL('../feed-chat.js', import.meta.url), 'utf8');
  const cssSrc = fs.readFileSync(new URL('../feed.css', import.meta.url), 'utf8');

  assert.equal(chatSrc.includes('au-chat-reel-only-wrap'), true, 'Reel-only chat messages must render frameless');
  assert.equal(chatSrc.includes('au-chat-reel-badge'), true, 'Vertical reel card must include frosted Reel badge');
  assert.equal(chatSrc.includes('au-chat-reel-scrim'), true, 'Vertical reel card must include gradient scrim');
  assert.equal(chatSrc.includes('Tap to watch'), false, 'Must remove clunky "Tap to watch" text');
  assert.equal(chatSrc.includes('YouTube Reel'), false, 'Must not show "YouTube Reel" branding');
  assert.equal(cssSrc.includes('aspect-ratio: 9 / 14;'), true, 'Shared chat reel card must have vertical portrait aspect ratio');
});

test('16. Clicking the Feed catalog nav tab or active Reels tab refreshes Feed Reels cleanly', () => {
  const appSrc = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const feedSrc = fs.readFileSync(new URL('../feed.js', import.meta.url), 'utf8');
  const reelsSrc = fs.readFileSync(new URL('../feed-reels.js', import.meta.url), 'utf8');

  assert.equal(appSrc.includes('getUnifiedFeedInstance().prepareRefreshOnMount()'), true);
  assert.equal(appSrc.includes('getUnifiedFeedInstance().refreshReels({ switchToReels: true })'), true);
  assert.equal(feedSrc.includes('prepareRefreshOnMount()'), true);
  assert.equal(feedSrc.includes('forceRefresh: Boolean(opts.forceRefresh)'), true);
  assert.equal(reelsSrc.includes('async function refreshReels()'), true);
  assert.equal(reelsSrc.includes('if (callbacks && callbacks.forceRefresh)'), true);
});


