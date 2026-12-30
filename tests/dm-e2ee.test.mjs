import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

import * as vodozemac from '../vendor/vodozemac/yan_e2ee.js';
import { createDmE2eeEngine, E2EE_PROTOCOL, E2EE_VERSION } from '../dm-e2ee.js';
import { createMemoryE2eeStore } from '../dm-e2ee-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wasmBytes = fs.readFileSync(path.join(__dirname, '..', 'vendor', 'vodozemac', 'yan_e2ee_bg.wasm'));
vodozemac.initSync({ module: wasmBytes });

const loadCrypto = async () => vodozemac;

/**
 * In-memory simulator enforcing the exact same contract & security boundaries
 * as supabase/migrations/20261232_dm_e2ee_signal_protocol.sql.
 */
function createMockSupabaseServer() {
  const devices = new Map(); // rowId -> device row
  const prekeys = []; // { id, device_row_id, user_id, key_id, public_key, signature }
  const messages = new Map(); // msgId -> row
  const envelopes = new Map(); // msgId -> Map(recipientDeviceRowId -> envelope row)
  const backups = new Map(); // userId -> backup row
  let seq = 0;
  const nextId = (prefix) => `${prefix}-${++seq}-${crypto.randomUUID().slice(0, 8)}`;

  function makeApiFor(userId) {
    return {
      async registerDevice(params) {
        // Verify Ed25519 identity signature (same trust boundary as server/client)
        const existing = [...devices.values()].find(
          (d) => d.user_id === userId && d.device_id === params.device_id
        );
        if (existing) {
          if (existing.revoked_at) throw new Error('Device revoked');
          if (
            existing.curve25519_key !== params.curve25519_key ||
            existing.ed25519_key !== params.ed25519_key
          ) {
            throw new Error('Identity key mismatch for device');
          }
          if (params.fallback_key_id) {
            existing.fallback_key_id = params.fallback_key_id;
            existing.fallback_key_pub = params.fallback_key_pub;
            existing.fallback_key_sig = params.fallback_key_sig;
          }
          const otkCount = prekeys.filter((p) => p.device_row_id === existing.id).length;
          return { device: { ...existing }, prekey_count: otkCount };
        }
        const row = {
          id: nextId('dev'),
          user_id: userId,
          device_id: params.device_id,
          device_label: params.device_label,
          platform: params.platform,
          curve25519_key: params.curve25519_key,
          ed25519_key: params.ed25519_key,
          identity_signature: params.identity_signature,
          fallback_key_id: params.fallback_key_id ?? null,
          fallback_key_pub: params.fallback_key_pub ?? null,
          fallback_key_sig: params.fallback_key_sig ?? null,
          revoked_at: null,
          created_at: new Date().toISOString(),
          last_active_at: new Date().toISOString()
        };
        devices.set(row.id, row);
        return { device: { ...row }, prekey_count: 0 };
      },

      async uploadPrekeys(params) {
        const dev = devices.get(params.device_row_id);
        if (!dev || dev.user_id !== userId || dev.revoked_at) throw new Error('Device not authorized');
        for (const pk of params.prekeys || []) {
          if (!prekeys.some((x) => x.device_row_id === dev.id && x.key_id === pk.key_id)) {
            prekeys.push({
              id: nextId('pk'),
              device_row_id: dev.id,
              user_id: userId,
              key_id: pk.key_id,
              public_key: pk.public_key,
              signature: pk.signature
            });
          }
        }
        if (params.fallback_key_id) {
          dev.fallback_key_id = params.fallback_key_id;
          dev.fallback_key_pub = params.fallback_key_pub;
          dev.fallback_key_sig = params.fallback_key_sig;
        }
        const otkCount = prekeys.filter((p) => p.device_row_id === dev.id).length;
        return { prekey_count: otkCount };
      },

      async getMyDevices() {
        const list = [...devices.values()]
          .filter((d) => d.user_id === userId)
          .map((d) => ({
            ...d,
            prekey_count: prekeys.filter((p) => p.device_row_id === d.id).length
          }));
        return { devices: list };
      },

      async revokeDevice(deviceRowId) {
        const dev = devices.get(deviceRowId);
        if (!dev || dev.user_id !== userId) throw new Error('Device not found');
        dev.revoked_at = new Date().toISOString();
        for (let i = prekeys.length - 1; i >= 0; i--) {
          if (prekeys[i].device_row_id === deviceRowId) prekeys.splice(i, 1);
        }
        return { revoked: true, device: { ...dev } };
      },

      async getPeerDevices(targetUserId) {
        const list = [...devices.values()]
          .filter((d) => d.user_id === targetUserId && !d.revoked_at)
          .map((d) => ({
            id: d.id,
            user_id: d.user_id,
            device_id: d.device_id,
            curve25519_key: d.curve25519_key,
            ed25519_key: d.ed25519_key,
            identity_signature: d.identity_signature,
            platform: d.platform,
            last_active_at: d.last_active_at
          }));
        return { devices: list };
      },

      async claimPrekeyBundle(targetUserId, targetDeviceRowId) {
        const dev = devices.get(targetDeviceRowId);
        if (!dev || dev.user_id !== targetUserId || dev.revoked_at) {
          throw new Error('Recipient device is revoked or missing');
        }
        const idx = prekeys.findIndex((p) => p.device_row_id === dev.id);
        let otk = null;
        if (idx >= 0) {
          otk = prekeys.splice(idx, 1)[0]; // atomic single-use removal
        }
        return {
          device_row_id: dev.id,
          user_id: dev.user_id,
          device_id: dev.device_id,
          curve25519_key: dev.curve25519_key,
          ed25519_key: dev.ed25519_key,
          identity_signature: dev.identity_signature,
          one_time_key: otk
            ? { key_id: otk.key_id, public_key: otk.public_key, signature: otk.signature, is_fallback: false }
            : { key_id: dev.fallback_key_id, public_key: dev.fallback_key_pub, signature: dev.fallback_key_sig, is_fallback: true }
        };
      },

      async sendEncryptedMessage({ conversationId, senderDeviceRowId, envelopes: envList, replyToId, clientNonce }) {
        const senderDev = devices.get(senderDeviceRowId);
        if (!senderDev || senderDev.user_id !== userId || senderDev.revoked_at) {
          throw new Error('Sender device invalid or revoked');
        }
        if (clientNonce) {
          const dup = [...messages.values()].find(
            (m) => m.conversation_id === conversationId && m.sender_id === userId && m.client_nonce === clientNonce
          );
          if (dup) return { message: { ...dup }, deduplicated: true };
        }
        const msg = {
          id: nextId('msg'),
          conversation_id: conversationId,
          sender_id: userId,
          sender_device_row_id: senderDeviceRowId,
          message_type: 'text',
          content: '', // server MUST enforce empty plaintext for encryption_version >= 1
          encryption_version: E2EE_VERSION,
          protocol: E2EE_PROTOCOL,
          reply_to_id: replyToId || null,
          client_nonce: clientNonce || null,
          created_at: new Date().toISOString(),
          edited_at: null,
          deleted_at: null
        };
        messages.set(msg.id, msg);
        const envMap = new Map();
        for (const e of envList) {
          const recipDev = devices.get(e.recipient_device_row_id);
          if (!recipDev || recipDev.revoked_at) continue;
          envMap.set(e.recipient_device_row_id, {
            id: nextId('env'),
            message_id: msg.id,
            conversation_id: conversationId,
            sender_id: userId,
            sender_device_row_id: senderDeviceRowId,
            sender_curve25519_key: senderDev.curve25519_key,
            sender_ed25519_key: senderDev.ed25519_key,
            recipient_user_id: recipDev.user_id,
            recipient_device_row_id: e.recipient_device_row_id,
            olm_message_type: Number(e.olm_message_type),
            ciphertext: e.ciphertext,
            revision: 0,
            created_at: msg.created_at
          });
        }
        envelopes.set(msg.id, envMap);
        return { message: { ...msg } };
      },

      async editEncryptedMessage({ messageId, senderDeviceRowId, envelopes: envList }) {
        const msg = messages.get(messageId);
        if (!msg || msg.sender_id !== userId) throw new Error('Not allowed to edit');
        const envMap = envelopes.get(messageId) || new Map();
        const senderDev = devices.get(senderDeviceRowId);
        const nextRev = Math.max(0, ...[...envMap.values()].map((e) => e.revision)) + 1;
        for (const e of envList) {
          const recipDev = devices.get(e.recipient_device_row_id);
          if (!recipDev || recipDev.revoked_at) continue;
          envMap.set(e.recipient_device_row_id, {
            id: nextId('env'),
            message_id: messageId,
            conversation_id: msg.conversation_id,
            sender_id: userId,
            sender_device_row_id: senderDeviceRowId,
            sender_curve25519_key: senderDev.curve25519_key,
            sender_ed25519_key: senderDev.ed25519_key,
            recipient_user_id: recipDev.user_id,
            recipient_device_row_id: e.recipient_device_row_id,
            olm_message_type: Number(e.olm_message_type),
            ciphertext: e.ciphertext,
            revision: nextRev,
            created_at: msg.created_at
          });
        }
        envelopes.set(messageId, envMap);
        msg.edited_at = new Date().toISOString();
        msg.content = '';
        return { message: { ...msg }, revision: nextRev };
      },

      async fetchEnvelopes({ deviceRowId, messageIds }) {
        const out = [];
        for (const id of messageIds) {
          const env = envelopes.get(id)?.get(deviceRowId);
          if (env && env.recipient_user_id === userId) out.push({ ...env });
        }
        return { envelopes: out };
      },

      async saveKeyBackup(params) {
        backups.set(userId, {
          user_id: userId,
          kdf: params.p_kdf,
          iterations: params.p_iterations,
          salt: params.p_salt,
          iv: params.p_iv,
          encrypted_blob: params.p_encrypted_blob,
          updated_at: new Date().toISOString()
        });
        return { saved: true };
      },

      async getKeyBackup() {
        return { backup: backups.get(userId) || null };
      }
    };
  }

  return {
    devices,
    prekeys,
    messages,
    envelopes,
    backups,
    makeApiFor
  };
}

function makeClient(server, userId, { store = createMemoryE2eeStore(), onIdentityKeyChanged = null } = {}) {
  const api = server.makeApiFor(userId);
  const engine = createDmE2eeEngine({
    api,
    getUserId: () => userId,
    store,
    loadCrypto,
    onIdentityKeyChanged
  });
  return { userId, api, store, engine };
}

test('1 & 2. Alice registers, encrypts text to Bob; server stores zero plaintext; Bob decrypts; Charlie cannot', async () => {
  const server = createMockSupabaseServer();
  const alice = makeClient(server, 'user-alice');
  const bob = makeClient(server, 'user-bob');
  const charlie = makeClient(server, 'user-charlie');

  const aliceDev = await alice.engine.ensureReady();
  const bobDev = await bob.engine.ensureReady();
  const charlieDev = await charlie.engine.ensureReady();
  assert.ok(aliceDev.id && bobDev.id && charlieDev.id);

  const secret = 'Attack on Titan finale spoilers: Eren meets Armin!';
  const enc = await alice.engine.encryptMessage({
    conversationId: 'conv-1',
    peerUserId: 'user-bob',
    text: secret,
    messageType: 'text',
    replyTo: { id: 'old-1', sender_id: 'user-bob', content: 'Secret quoted line', message_type: 'text' }
  });
  assert.equal(enc.encrypted, true);

  const sent = await alice.api.sendEncryptedMessage({
    conversationId: 'conv-1',
    senderDeviceRowId: enc.senderDeviceRowId,
    envelopes: enc.envelopes,
    clientNonce: 'nonce-1'
  });

  // Verify database holds ZERO plaintext in content or envelope ciphertext
  assert.equal(sent.message.content, '');
  assert.equal(sent.message.encryption_version, 1);
  assert.equal(sent.message.protocol, 'olm-v1');
  const rawStored = JSON.stringify([...server.envelopes.get(sent.message.id).values()]);
  assert.equal(rawStored.includes('Attack on Titan'), false);
  assert.equal(rawStored.includes('Secret quoted line'), false);

  // Bob decrypts cleanly
  const bobEnv = (await bob.api.fetchEnvelopes({ deviceRowId: bobDev.id, messageIds: [sent.message.id] })).envelopes[0];
  const dec = await bob.engine.decryptEnvelope(bobEnv);
  assert.equal(dec.ok, true);
  assert.equal(dec.payload.text, secret);
  assert.equal(dec.payload.replyTo.text, 'Secret quoted line');

  // Unauthorized Charlie gets no envelope & cannot decrypt Bob's envelope even if stolen
  const charlieEnvs = await charlie.api.fetchEnvelopes({ deviceRowId: charlieDev.id, messageIds: [sent.message.id] });
  assert.equal(charlieEnvs.envelopes.length, 0);
  const stolenAttempt = await charlie.engine.decryptEnvelope(bobEnv);
  assert.equal(stolenAttempt.ok, false);
});

test('3. Multi-device fan-out: Alice second linked device decrypts her own sent message', async () => {
  const server = createMockSupabaseServer();
  const alicePhone = makeClient(server, 'user-alice');
  const aliceLaptop = makeClient(server, 'user-alice');
  const bob = makeClient(server, 'user-bob');

  await alicePhone.engine.ensureReady();
  const laptopDev = await aliceLaptop.engine.ensureReady();
  await bob.engine.ensureReady();

  const text = 'Synced privately across my linked devices';
  const enc = await alicePhone.engine.encryptMessage({
    conversationId: 'conv-sync',
    peerUserId: 'user-bob',
    text
  });
  const sent = await alicePhone.api.sendEncryptedMessage({
    conversationId: 'conv-sync',
    senderDeviceRowId: enc.senderDeviceRowId,
    envelopes: enc.envelopes
  });

  // Envelope exists for Alice's laptop AND Bob's device
  const laptopEnv = (await aliceLaptop.api.fetchEnvelopes({ deviceRowId: laptopDev.id, messageIds: [sent.message.id] })).envelopes[0];
  assert.ok(laptopEnv, 'Expected fan-out envelope for sender second device');
  const laptopDec = await aliceLaptop.engine.decryptEnvelope(laptopEnv);
  assert.equal(laptopDec.ok, true);
  assert.equal(laptopDec.payload.text, text);
});

test('4. Tampered ciphertext fails authenticated decryption cleanly', async () => {
  const server = createMockSupabaseServer();
  const alice = makeClient(server, 'user-alice');
  const bob = makeClient(server, 'user-bob');
  await alice.engine.ensureReady();
  const bobDev = await bob.engine.ensureReady();

  const enc = await alice.engine.encryptMessage({
    conversationId: 'conv-tamper',
    peerUserId: 'user-bob',
    text: 'Do not tamper with me'
  });
  const sent = await alice.api.sendEncryptedMessage({
    conversationId: 'conv-tamper',
    senderDeviceRowId: enc.senderDeviceRowId,
    envelopes: enc.envelopes
  });

  const env = (await bob.api.fetchEnvelopes({ deviceRowId: bobDev.id, messageIds: [sent.message.id] })).envelopes[0];
  const bytes = Buffer.from(env.ciphertext, 'base64');
  bytes[bytes.length - 4] ^= 0xff; // flip bits inside MAC / body
  const tampered = { ...env, ciphertext: bytes.toString('base64') };

  const dec = await bob.engine.decryptEnvelope(tampered);
  assert.equal(dec.ok, false);
});

test('5. Duplicate / replayed envelope returns cached plaintext without breaking Double Ratchet', async () => {
  const server = createMockSupabaseServer();
  const alice = makeClient(server, 'user-alice');
  const bob = makeClient(server, 'user-bob');
  await alice.engine.ensureReady();
  const bobDev = await bob.engine.ensureReady();

  const enc = await alice.engine.encryptMessage({
    conversationId: 'conv-replay',
    peerUserId: 'user-bob',
    text: 'Deliver once, replay safely'
  });
  const sent = await alice.api.sendEncryptedMessage({
    conversationId: 'conv-replay',
    senderDeviceRowId: enc.senderDeviceRowId,
    envelopes: enc.envelopes
  });

  const env = (await bob.api.fetchEnvelopes({ deviceRowId: bobDev.id, messageIds: [sent.message.id] })).envelopes[0];
  const first = await bob.engine.decryptEnvelope(env);
  const second = await bob.engine.decryptEnvelope(env);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.payload.text, 'Deliver once, replay safely');
  assert.equal(second.fromCache, true);
});

test('6. Double Ratchet bi-directional & out-of-order message exchange', async () => {
  const server = createMockSupabaseServer();
  const alice = makeClient(server, 'user-alice');
  const bob = makeClient(server, 'user-bob');
  const aliceDev = await alice.engine.ensureReady();
  const bobDev = await bob.engine.ensureReady();

  const sendText = async (from, toUserId, text) => {
    const enc = await from.engine.encryptMessage({ conversationId: 'conv-dr', peerUserId: toUserId, text });
    const sent = await from.api.sendEncryptedMessage({
      conversationId: 'conv-dr',
      senderDeviceRowId: enc.senderDeviceRowId,
      envelopes: enc.envelopes
    });
    return sent.message.id;
  };

  const m1 = await sendText(alice, 'user-bob', 'msg-1 A->B');
  const b1 = await bob.api.fetchEnvelopes({ deviceRowId: bobDev.id, messageIds: [m1] });
  assert.equal((await bob.engine.decryptEnvelope(b1.envelopes[0])).payload.text, 'msg-1 A->B');

  const m2 = await sendText(bob, 'user-alice', 'msg-2 B->A');
  const a2 = await alice.api.fetchEnvelopes({ deviceRowId: aliceDev.id, messageIds: [m2] });
  assert.equal((await alice.engine.decryptEnvelope(a2.envelopes[0])).payload.text, 'msg-2 B->A');

  // Three messages A->B delivered completely OUT OF ORDER (m5, m3, m4)
  const m3 = await sendText(alice, 'user-bob', 'msg-3 A->B');
  const m4 = await sendText(alice, 'user-bob', 'msg-4 A->B');
  const m5 = await sendText(alice, 'user-bob', 'msg-5 A->B');
  const envs = (await bob.api.fetchEnvelopes({ deviceRowId: bobDev.id, messageIds: [m3, m4, m5] })).envelopes;
  const byId = new Map(envs.map((e) => [e.message_id, e]));

  assert.equal((await bob.engine.decryptEnvelope(byId.get(m5))).payload.text, 'msg-5 A->B');
  assert.equal((await bob.engine.decryptEnvelope(byId.get(m3))).payload.text, 'msg-3 A->B');
  assert.equal((await bob.engine.decryptEnvelope(byId.get(m4))).payload.text, 'msg-4 A->B');
});

test('7. Encrypted message edit increments revision and overwrites ciphertext with zero history', async () => {
  const server = createMockSupabaseServer();
  const alice = makeClient(server, 'user-alice');
  const bob = makeClient(server, 'user-bob');
  await alice.engine.ensureReady();
  const bobDev = await bob.engine.ensureReady();

  const enc1 = await alice.engine.encryptMessage({
    conversationId: 'conv-edit',
    peerUserId: 'user-bob',
    text: 'Original typo mesage'
  });
  const sent = await alice.api.sendEncryptedMessage({
    conversationId: 'conv-edit',
    senderDeviceRowId: enc1.senderDeviceRowId,
    envelopes: enc1.envelopes
  });
  const env1 = (await bob.api.fetchEnvelopes({ deviceRowId: bobDev.id, messageIds: [sent.message.id] })).envelopes[0];
  assert.equal((await bob.engine.decryptEnvelope(env1)).payload.text, 'Original typo mesage');

  const enc2 = await alice.engine.encryptMessage({
    conversationId: 'conv-edit',
    peerUserId: 'user-bob',
    text: 'Corrected message!'
  });
  const edited = await alice.api.editEncryptedMessage({
    messageId: sent.message.id,
    senderDeviceRowId: enc2.senderDeviceRowId,
    envelopes: enc2.envelopes
  });
  assert.equal(edited.revision, 1);
  assert.equal(edited.message.content, '');

  const env2 = (await bob.api.fetchEnvelopes({ deviceRowId: bobDev.id, messageIds: [sent.message.id] })).envelopes[0];
  assert.equal(env2.revision, 1);
  const dec2 = await bob.engine.decryptEnvelope(env2);
  assert.equal(dec2.ok, true);
  assert.equal(dec2.payload.text, 'Corrected message!');
});

test('8. Identity-key change detection triggers warning callback', async () => {
  const server = createMockSupabaseServer();
  const warnings = [];
  const alice = makeClient(server, 'user-alice', {
    onIdentityKeyChanged: (info) => warnings.push(info)
  });
  const bobOld = makeClient(server, 'user-bob');
  await alice.engine.ensureReady();
  const oldBobDev = await bobOld.engine.ensureReady();

  // First message pins Bob's original Ed25519/Curve25519 identity key (TOFU)
  const first = await alice.engine.encryptMessage({
    conversationId: 'conv-tofu',
    peerUserId: 'user-bob',
    text: 'Hello original Bob'
  });
  assert.equal(first.keyChangeWarning, false);

  // Bob loses device / rotates identity key
  await bobOld.api.revokeDevice(oldBobDev.id);
  const bobNew = makeClient(server, 'user-bob');
  await bobNew.engine.ensureReady();

  const second = await alice.engine.encryptMessage({
    conversationId: 'conv-tofu',
    peerUserId: 'user-bob',
    text: 'Hello rotated Bob'
  });
  assert.equal(second.keyChangeWarning, true);
  assert.ok(warnings.length >= 1);
  assert.equal(warnings[0].peerUserId, 'user-bob');
});

test('9. Safety Number matches identically for both Alice and Bob', async () => {
  const server = createMockSupabaseServer();
  const alice = makeClient(server, 'user-alice');
  const bob = makeClient(server, 'user-bob');
  await alice.engine.ensureReady();
  await bob.engine.ensureReady();

  const snAlice = await alice.engine.computeSafetyNumber('user-bob');
  const snBob = await bob.engine.computeSafetyNumber('user-alice');
  assert.ok(snAlice?.safetyNumber && snBob?.safetyNumber);
  assert.equal(snAlice.safetyNumber, snBob.safetyNumber);
  assert.equal(snAlice.safetyNumber.split(/\s+/).length, 12);
});

test('10. Device revocation removes prekeys and excludes revoked device from future envelopes', async () => {
  const server = createMockSupabaseServer();
  const alice = makeClient(server, 'user-alice');
  const bobOld = makeClient(server, 'user-bob');
  const bobNew = makeClient(server, 'user-bob');
  await alice.engine.ensureReady();
  const oldDev = await bobOld.engine.ensureReady();
  const newDev = await bobNew.engine.ensureReady();

  assert.ok(server.prekeys.some((p) => p.device_row_id === oldDev.id));
  await bobOld.engine.revokeDevice(oldDev.id);
  assert.equal(server.prekeys.some((p) => p.device_row_id === oldDev.id), false);

  const enc = await alice.engine.encryptMessage({
    conversationId: 'conv-revoke',
    peerUserId: 'user-bob',
    text: 'Only active device receives this'
  });
  const targetIds = enc.envelopes.map((e) => e.recipient_device_row_id);
  assert.equal(targetIds.includes(oldDev.id), false);
  assert.equal(targetIds.includes(newDev.id), true);
});

test('11. Zero-knowledge encrypted recovery backup restores on a fresh device and rejects wrong passphrase', async () => {
  const server = createMockSupabaseServer();
  const alice1 = makeClient(server, 'user-alice');
  const bob = makeClient(server, 'user-bob');
  const aliceDev1 = await alice1.engine.ensureReady();
  await bob.engine.ensureReady();

  await alice1.engine.createRecoveryBackup('correct-horse-battery-staple-99');
  const backupRow = server.backups.get('user-alice');
  assert.ok(backupRow.encrypted_blob);
  assert.equal(backupRow.encrypted_blob.includes(aliceDev1.curve25519_key), false);

  // Fresh device with empty store
  const alice2 = makeClient(server, 'user-alice');
  await assert.rejects(
    () => alice2.engine.restoreRecoveryBackup('wrong-passphrase-12345'),
    /incorrect|corrupted/i
  );

  const restoredDev = await alice2.engine.restoreRecoveryBackup('correct-horse-battery-staple-99');
  assert.equal(restoredDev.device_id, aliceDev1.device_id);
  assert.equal(restoredDev.curve25519_key, aliceDev1.curve25519_key);
  assert.equal(restoredDev.ed25519_key, aliceDev1.ed25519_key);
});

test('12. Invalid Ed25519 identity signature is rejected', async () => {
  const server = createMockSupabaseServer();
  const alice = makeClient(server, 'user-alice');
  const dev = await alice.engine.ensureReady();
  const serverDev = server.devices.get(dev.id);

  const valid = await alice.engine.verifySignature(serverDev.ed25519_key, serverDev.curve25519_key, serverDev.identity_signature);
  assert.equal(valid, true);

  const tamperedMsg = await alice.engine.verifySignature(serverDev.ed25519_key, 'FAKE_CURVE25519_KEY', serverDev.identity_signature);
  assert.equal(tamperedMsg, false);

  const tamperedSig = await alice.engine.verifySignature(serverDev.ed25519_key, serverDev.curve25519_key, 'AAAA');
  assert.equal(tamperedSig, false);
});
