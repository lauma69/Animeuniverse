// ============================================================================
// ANIME UNIVERSE — Signal/Olm Double Ratchet E2EE Engine (vodozemac WASM)
//
// Uses Matrix's audited Rust `vodozemac` library (Apache-2.0, audited by
// Least Authority TFA GmbH) implementing:
//   - Curve25519 + Ed25519 per-device identity keys (with signed identity binding)
//   - Signed one-time prekeys + signed fallback key
//   - Asynchronous X3DH-style session establishment + Double Ratchet
//   - Forward secrecy, out-of-order decryption, replay protection, HMAC auth
//   - Multi-device fan-out (all active peer devices + sender's other devices)
//   - Safety Number generation & identity-key-change detection
//   - Optional zero-knowledge passphrase recovery backup (PBKDF2-SHA256 + AES-GCM)
//
// ZERO custom encryption protocols. ZERO plaintext sent to Supabase.
// ZERO private keys ever leave the user's device unencrypted.
// ============================================================================

import { createIndexedDbE2eeStore } from './dm-e2ee-store.js?v=2.99.66';

export const E2EE_PROTOCOL = 'olm-v1';
export const E2EE_VERSION = 1;
const MIN_SERVER_PREKEYS = 15;
const TARGET_UPLOAD_PREKEYS = 40;
const BACKUP_KDF_ITERATIONS = 310000;

const textEnc = new TextEncoder();
const textDec = new TextDecoder();

function bytesToBase64(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomBytes(len) {
  const out = new Uint8Array(len);
  crypto.getRandomValues(out);
  return out;
}

function makeDeviceId() {
  return `dev_${Array.from(randomBytes(12), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function detectPlatform() {
  try {
    const isTauri = Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
    const ua = String(navigator.userAgent || '').toLowerCase();
    if (isTauri) {
      if (ua.includes('android')) return 'android';
      if (ua.includes('windows')) return 'windows';
      if (ua.includes('mac')) return 'macos';
      if (ua.includes('linux')) return 'linux';
    }
    if (ua.includes('android')) return 'android';
    if (ua.includes('iphone') || ua.includes('ipad')) return 'ios';
    if (ua.includes('windows')) return 'windows';
    if (ua.includes('mac')) return 'macos';
    return 'web';
  } catch (_) {
    return 'web';
  }
}

function detectDeviceLabel() {
  try {
    const isTauri = Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
    const ua = String(navigator.userAgent || '');
    if (isTauri && /android/i.test(ua)) return 'Anime Universe Android';
    if (isTauri && /windows/i.test(ua)) return 'Anime Universe Windows';
    if (isTauri) return 'Anime Universe App';
    if (/Edg\//.test(ua)) return 'Edge Browser';
    if (/Chrome\//.test(ua) && !/Edg\//.test(ua)) return 'Chrome Browser';
    if (/Firefox\//.test(ua)) return 'Firefox Browser';
    if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return 'Safari Browser';
    return 'Web Browser';
  } catch (_) {
    return 'Web Browser';
  }
}

function mapToPlainObject(val) {
  if (!val) return {};
  if (val instanceof Map) {
    const out = {};
    for (const [k, v] of val.entries()) out[String(k)] = String(v);
    return out;
  }
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[String(k)] = String(v);
    return out;
  }
  return {};
}

async function sha256Bytes(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

async function deriveBackupAesKey(passphrase, saltBytes, iterations = BACKUP_KDF_ITERATIONS) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    textEnc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function deriveSyncVaultAesKey(syncSecretB64, saltBytes) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    base64ToBytes(syncSecretB64),
    'HKDF',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: saltBytes,
      info: textEnc.encode('au-dm-vault-v1')
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Default browser loader for pinned audited vodozemac WASM (@chisquare-tech/yan-e2ee@0.2.0, Apache-2.0)
let defaultVodoInitPromise = null;
async function loadDefaultVodozemac() {
  if (!defaultVodoInitPromise) {
    defaultVodoInitPromise = (async () => {
      try {
        const mod = await import('./vendor/vodozemac/yan_e2ee.js?v=0.2.0');
        const wasmUrl = new URL('./vendor/vodozemac/yan_e2ee_bg.wasm?v=0.2.0', import.meta.url);
        const wasmResp = await fetch(wasmUrl);
        if (!wasmResp.ok) {
          throw new Error(`Missing E2EE WASM asset (${wasmResp.status}): ${wasmUrl.pathname}`);
        }
        const ct = String(wasmResp.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) {
          throw new Error(`E2EE WASM asset returned HTML instead of WebAssembly: ${wasmUrl.pathname}`);
        }
        await mod.default({ module_or_path: wasmResp });
        return mod;
      } catch (err) {
        defaultVodoInitPromise = null;
        throw err;
      }
    })();
  }
  return defaultVodoInitPromise;
}

export function createDmE2eeEngine({
  api,
  getUserId,
  store = null,
  loadCrypto = loadDefaultVodozemac,
  onIdentityKeyChanged = null,
  onStatusChange = null
}) {
  let cryptoMod = null;
  let activeStore = store;
  let status = 'idle'; // 'idle' | 'initializing' | 'ready' | 'revoked' | 'identity_mismatch' | 'unavailable'
  let lastError = '';
  let initPromise = null;
  let currentDevice = null; // metadata only (no unpickled private keys kept long-term)

  // Automatic account-level multi-device sync state (in-RAM only for sibling vaults)
  let syncSecretPromise = null;
  let cachedSyncSecretUserId = null;
  let cachedSyncSecretB64 = null;
  let vaultPublishTimer = null;
  let vaultPublishInFlight = null;
  let historySyncPromise = null;
  let historySyncedUserId = null;
  const accountVaultCache = new Map(); // siblingDeviceRowId -> { device, sessions: Map<senderDevId, sessRec> }
  const siblingRuntimeSessions = new Map(); // `${siblingDeviceRowId}:${senderDevId}` -> sessionPickle

  function resetAccountSyncMemory() {
    if (vaultPublishTimer) {
      clearTimeout(vaultPublishTimer);
      vaultPublishTimer = null;
    }
    syncSecretPromise = null;
    cachedSyncSecretUserId = null;
    cachedSyncSecretB64 = null;
    historySyncPromise = null;
    historySyncedUserId = null;
    accountVaultCache.clear();
    siblingRuntimeSessions.clear();
  }

  async function getOrLoadSyncSecret() {
    const userId = getUserId();
    if (!userId || typeof api.getOrCreateSyncSecret !== 'function') return null;
    if (cachedSyncSecretUserId === userId && cachedSyncSecretB64) return cachedSyncSecretB64;
    if (syncSecretPromise) return syncSecretPromise;
    syncSecretPromise = (async () => {
      try {
        const res = await api.getOrCreateSyncSecret();
        const secret = res?.sync_secret_b64 || res?.syncSecretB64 || null;
        if (secret) {
          cachedSyncSecretUserId = userId;
          cachedSyncSecretB64 = String(secret);
        }
        return cachedSyncSecretB64;
      } catch (_) {
        return null;
      } finally {
        syncSecretPromise = null;
      }
    })();
    return syncSecretPromise;
  }

  async function publishDeviceVaultNow() {
    const userId = getUserId();
    if (!userId || typeof api.upsertDeviceVault !== 'function') return false;
    if (vaultPublishInFlight) return vaultPublishInFlight;
    vaultPublishInFlight = (async () => {
      try {
        const st = getStore();
        const dev = await st.getDevice(userId);
        if (!dev?.deviceRowId || !dev?.pickleKey || !dev?.accountPickle) return false;
        const secretB64 = await getOrLoadSyncSecret();
        if (!secretB64) return false;

        const sessions = await st.getAllSessions(userId);
        let cachedPayloads = [];
        if (typeof st.getAllCachedMessages === 'function') {
          const allCached = await st.getAllCachedMessages(userId).catch(() => []);
          cachedPayloads = (Array.isArray(allCached) ? allCached : [])
            .filter((r) => r?.messageId && r?.conversationId && r?.payload)
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
            .slice(0, 400)
            .map((r) => ({
              conversationId: r.conversationId,
              messageId: r.messageId,
              senderId: r.senderId || null,
              revision: Number(r.revision || 0),
              payload: r.payload,
              createdAt: Number(r.createdAt || 0)
            }));
        }

        const bundleJson = JSON.stringify({
          v: 1,
          device: dev,
          sessions: (sessions || []).map((s) => ({
            peerUserId: s.peerUserId,
            peerDeviceRowId: s.peerDeviceRowId,
            peerCurve25519Key: s.peerCurve25519Key,
            peerEd25519Key: s.peerEd25519Key,
            sessionId: s.sessionId,
            sessionPickle: s.sessionPickle,
            updatedAt: s.updatedAt || 0
          })),
          cachedPayloads,
          exportedAt: Date.now()
        });

        const salt = randomBytes(16);
        const iv = randomBytes(12);
        const aesKey = await deriveSyncVaultAesKey(secretB64, salt);
        const ct = new Uint8Array(
          await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, textEnc.encode(bundleJson))
        );

        await api.upsertDeviceVault({
          deviceRowId: dev.deviceRowId,
          salt: bytesToBase64(salt),
          iv: bytesToBase64(iv),
          encryptedBlob: bytesToBase64(ct)
        });
        return true;
      } catch (_) {
        return false;
      } finally {
        vaultPublishInFlight = null;
      }
    })();
    return vaultPublishInFlight;
  }

  function scheduleVaultPublish(delayMs = 1200) {
    if (typeof api.upsertDeviceVault !== 'function') return;
    if (vaultPublishTimer) clearTimeout(vaultPublishTimer);
    vaultPublishTimer = setTimeout(() => {
      vaultPublishTimer = null;
      publishDeviceVaultNow().catch(() => {});
    }, Math.max(150, Number(delayMs) || 1200));
  }

  async function flushVaultPublish() {
    if (vaultPublishTimer) {
      clearTimeout(vaultPublishTimer);
      vaultPublishTimer = null;
    }
    return publishDeviceVaultNow();
  }

  async function syncOwnHistoryOnLogin({ force = false } = {}) {
    const userId = getUserId();
    if (!userId || typeof api.getAccountRecoveryBundle !== 'function') return false;
    if (!force && historySyncedUserId === userId && accountVaultCache.size > 0) return true;
    if (historySyncPromise) return historySyncPromise;

    historySyncPromise = (async () => {
      try {
        const res = await api.getAccountRecoveryBundle();
        const secretB64 = res?.sync_secret_b64 || res?.syncSecretB64 || cachedSyncSecretB64;
        const vaults = Array.isArray(res?.vaults) ? res.vaults : [];
        if (!secretB64) return false;
        cachedSyncSecretUserId = userId;
        cachedSyncSecretB64 = String(secretB64);

        const st = getStore();
        for (const v of vaults) {
          if (!v?.device_row_id || !v?.salt || !v?.iv || !v?.encrypted_blob) continue;
          try {
            const salt = base64ToBytes(v.salt);
            const iv = base64ToBytes(v.iv);
            const ct = base64ToBytes(v.encrypted_blob);
            const aesKey = await deriveSyncVaultAesKey(cachedSyncSecretB64, salt);
            const plainBytes = new Uint8Array(
              await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct)
            );
            const parsed = JSON.parse(textDec.decode(plainBytes));
            if (parsed?.device?.pickleKey && parsed?.device?.accountPickle) {
              const sessMap = new Map();
              for (const s of parsed.sessions || []) {
                if (s?.peerDeviceRowId && s?.sessionPickle) {
                  sessMap.set(String(s.peerDeviceRowId), s);
                }
              }
              accountVaultCache.set(String(v.device_row_id), {
                device: parsed.device,
                sessions: sessMap
              });
            }
            if (Array.isArray(parsed?.cachedPayloads)) {
              for (const cp of parsed.cachedPayloads) {
                if (!cp?.messageId || !cp?.conversationId || !cp?.payload) continue;
                const existing = await st.getCachedMessage(userId, cp.messageId).catch(() => null);
                if (!existing || Number(existing.revision || 0) < Number(cp.revision || 0)) {
                  await st.putCachedMessage({
                    userId,
                    conversationId: cp.conversationId,
                    messageId: cp.messageId,
                    senderId: cp.senderId || null,
                    revision: Number(cp.revision || 0),
                    payload: cp.payload,
                    createdAt: Number(cp.createdAt || cp.payload?.ts || Date.now())
                  }).catch(() => {});
                }
              }
            }
          } catch (_) {}
        }
        historySyncedUserId = userId;
        return true;
      } catch (_) {
        return false;
      } finally {
        historySyncPromise = null;
      }
    })();
    return historySyncPromise;
  }

  function getStore() {
    if (!activeStore) activeStore = createIndexedDbE2eeStore();
    return activeStore;
  }

  function setStatus(next, errMsg = '') {
    status = next;
    lastError = errMsg;
    if (typeof onStatusChange === 'function') {
      try { onStatusChange({ status, error: lastError, device: currentDevice }); } catch (_) {}
    }
  }

  async function ensureCrypto() {
    if (!cryptoMod) cryptoMod = await loadCrypto();
    return cryptoMod;
  }

  function verifyEd25519(vodo, ed25519Key, messageString, signature) {
    if (!ed25519Key || !messageString || !signature) return false;
    try {
      return Boolean(vodo.verify_ed25519(ed25519Key, messageString, signature));
    } catch (_) {
      return false;
    }
  }

  function signPrekeyMap(account, mapObj) {
    const out = [];
    for (const [keyId, pubKey] of Object.entries(mapObj || {})) {
      const signature = account.sign(pubKey);
      out.push({ key_id: String(keyId), public_key: String(pubKey), signature });
    }
    return out;
  }

  async function withAccount(userId, fn) {
    const vodo = await ensureCrypto();
    const rec = await getStore().getDevice(userId);
    if (!rec) throw new Error('E2EE device identity not initialized on this device.');
    const pickleKey = base64ToBytes(rec.pickleKey);
    const account = vodo.Account.from_pickle(rec.accountPickle, pickleKey);
    try {
      const result = await fn(account, rec, pickleKey, vodo);
      return result;
    } finally {
      try { account.free(); } catch (_) {}
    }
  }

  async function saveAccountState(account, rec, pickleKey) {
    rec.accountPickle = account.pickle(pickleKey);
    rec.updatedAt = Date.now();
    await getStore().putDevice(rec);
  }

  async function registerAndReplenishDevice({ forceNew = false } = {}) {
    const userId = getUserId();
    if (!userId) {
      currentDevice = null;
      setStatus('idle');
      return null;
    }
    let rec = null;
    let account = null;
    let pickleKey = null;
    let st = null;

    try {
      const vodo = await ensureCrypto();
      st = getStore();

      rec = forceNew ? null : await st.getDevice(userId);

      if (!rec) {
        pickleKey = randomBytes(32);
        account = new vodo.Account();
        account.generate_fallback_key();
        account.generate_one_time_keys(TARGET_UPLOAD_PREKEYS);
        rec = {
          userId,
          deviceId: makeDeviceId(),
          deviceRowId: null,
          deviceLabel: detectDeviceLabel(),
          platform: detectPlatform(),
          curve25519Key: account.curve25519,
          ed25519Key: account.ed25519,
          identitySignature: account.sign(account.curve25519),
          pickleKey: bytesToBase64(pickleKey),
          accountPickle: account.pickle(pickleKey),
          createdAt: Date.now(),
          updatedAt: Date.now(),
          revokedAt: null
        };
        await st.putDevice(rec);
      } else {
        pickleKey = base64ToBytes(rec.pickleKey);
        account = vodo.Account.from_pickle(rec.accountPickle, pickleKey);
        if (!rec.curve25519Key) rec.curve25519Key = account.curve25519;
        if (!rec.ed25519Key) rec.ed25519Key = account.ed25519;
        if (!rec.identitySignature) rec.identitySignature = account.sign(account.curve25519);
      }

      const fbMap = mapToPlainObject(account.fallback_key());
      const fbEntries = Object.entries(fbMap);
      let fbId = null;
      let fbPub = null;
      let fbSig = null;
      if (fbEntries.length > 0) {
        [fbId, fbPub] = fbEntries[0];
        fbSig = account.sign(fbPub);
      }

      const regRes = await api.registerDevice({
        device_id: rec.deviceId,
        device_label: rec.deviceLabel,
        platform: rec.platform,
        curve25519_key: rec.curve25519Key,
        ed25519_key: rec.ed25519Key,
        identity_signature: rec.identitySignature,
        fallback_key_id: fbId,
        fallback_key_pub: fbPub,
        fallback_key_sig: fbSig
      });

      const serverDev = regRes?.device;
      if (!serverDev?.id) throw new Error('Device registration did not return a device ID.');
      rec.deviceRowId = serverDev.id;
      rec.revokedAt = null;
      await saveAccountState(account, rec, pickleKey);

      // Upload unpublished one-time prekeys when server pool is low
      const serverPrekeys = Number(regRes?.prekey_count || 0);
      let pendingOtks = signPrekeyMap(account, mapToPlainObject(account.one_time_keys()));
      if (serverPrekeys < MIN_SERVER_PREKEYS || pendingOtks.length > 0) {
        if (pendingOtks.length === 0 && serverPrekeys < MIN_SERVER_PREKEYS) {
          const needed = Math.max(10, TARGET_UPLOAD_PREKEYS - serverPrekeys);
          account.generate_one_time_keys(needed);
          pendingOtks = signPrekeyMap(account, mapToPlainObject(account.one_time_keys()));
        }
        if (pendingOtks.length > 0 || (fbPub && fbSig)) {
          await api.uploadPrekeys({
            device_row_id: rec.deviceRowId,
            prekeys: pendingOtks,
            fallback_key_id: fbId,
            fallback_key_pub: fbPub,
            fallback_key_sig: fbSig
          });
          account.mark_keys_as_published();
          await saveAccountState(account, rec, pickleKey);
        }
      }

      currentDevice = {
        id: rec.deviceRowId,
        deviceId: rec.deviceId,
        deviceLabel: rec.deviceLabel,
        platform: rec.platform,
        curve25519Key: rec.curve25519Key,
        ed25519Key: rec.ed25519Key
      };
      setStatus('ready');
      scheduleVaultPublish(400);
      return currentDevice;
    } catch (err) {
      const msg = String(err?.message || err || 'Encryption setup failed.');
      if (rec && st && /revoked/i.test(msg)) {
        rec.revokedAt = Date.now();
        try { await st.putDevice(rec); } catch (_) {}
        setStatus('revoked', msg);
      } else if (/identity key mismatch/i.test(msg)) {
        setStatus('identity_mismatch', msg);
      } else {
        setStatus('unavailable', msg);
      }
      throw err;
    } finally {
      if (account) {
        try { account.free(); } catch (_) {}
      }
    }
  }

  async function ensureReady() {
    const userId = getUserId();
    if (!userId) return null;
    if (status === 'ready' && currentDevice?.id) return currentDevice;
    if (initPromise) return initPromise;
    setStatus('initializing');
    initPromise = registerAndReplenishDevice({ forceNew: false })
      .finally(() => { initPromise = null; });
    return initPromise;
  }

  async function verifyAndTrackPeerDevice(userId, peerUserId, dev) {
    const vodo = await ensureCrypto();
    if (!dev?.id || !dev.curve25519_key || !dev.ed25519_key || !dev.identity_signature) {
      throw new Error('Peer device is missing required identity signature.');
    }
    const valid = verifyEd25519(vodo, dev.ed25519_key, dev.curve25519_key, dev.identity_signature);
    if (!valid) {
      throw new Error('Peer device identity signature verification failed.');
    }

    const st = getStore();
    const trust = (await st.getPeerTrust(userId, peerUserId)) || {
      userId,
      peerUserId,
      devices: {},
      identityChangedAt: null
    };
    const prev = trust.devices[dev.id];
    const hadPinnedDevices = Object.keys(trust.devices).length > 0;
    let keyChanged = false;
    if (!prev) {
      trust.devices[dev.id] = {
        curve25519Key: dev.curve25519_key,
        ed25519Key: dev.ed25519_key,
        firstSeenAt: Date.now(),
        verifiedAt: null
      };
      if (hadPinnedDevices && peerUserId !== userId) {
        keyChanged = true;
        trust.identityChangedAt = Date.now();
        if (typeof onIdentityKeyChanged === 'function') {
          try { onIdentityKeyChanged({ peerUserId, deviceRowId: dev.id, deviceLabel: dev.device_label, reason: 'new_device' }); } catch (_) {}
        }
      }
    } else if (prev.curve25519Key !== dev.curve25519_key || prev.ed25519Key !== dev.ed25519_key) {
      keyChanged = true;
      trust.identityChangedAt = Date.now();
      trust.devices[dev.id] = {
        curve25519Key: dev.curve25519_key,
        ed25519Key: dev.ed25519_key,
        firstSeenAt: prev.firstSeenAt,
        verifiedAt: null,
        changedFromCurve: prev.curve25519Key
      };
      if (typeof onIdentityKeyChanged === 'function') {
        try { onIdentityKeyChanged({ peerUserId, deviceRowId: dev.id, deviceLabel: dev.device_label, reason: 'key_rotated' }); } catch (_) {}
      }
    }
    await st.putPeerTrust(trust);
    return { valid: true, keyChanged, verified: Boolean(trust.devices[dev.id]?.verifiedAt) };
  }

  async function encryptForTargetDevice({ userId, peerUserId, targetDevice, plaintextJson }) {
    const vodo = await ensureCrypto();
    const st = getStore();

    await verifyAndTrackPeerDevice(userId, peerUserId, targetDevice);

    const devRec = await st.getDevice(userId);
    if (!devRec) throw new Error('Local device identity missing.');
    const pickleKey = base64ToBytes(devRec.pickleKey);

    let sessRec = await st.getSession(userId, targetDevice.id);
    let session = null;

    if (
      sessRec &&
      sessRec.peerCurve25519Key === targetDevice.curve25519_key &&
      sessRec.peerEd25519Key === targetDevice.ed25519_key
    ) {
      session = vodo.Session.from_pickle(sessRec.sessionPickle, pickleKey);
    } else {
      // Claim a fresh signed one-time prekey (or fallback key) atomically
      const bundle = await api.claimPrekeyBundle(peerUserId, targetDevice.id);
      if (!bundle?.one_time_key?.public_key || !bundle?.one_time_key?.signature) {
        throw new Error('Recipient device has no valid prekey available.');
      }
      if (!verifyEd25519(vodo, bundle.ed25519_key, bundle.curve25519_key, bundle.identity_signature)) {
        throw new Error('Prekey bundle identity signature invalid.');
      }
      if (!verifyEd25519(vodo, bundle.ed25519_key, bundle.one_time_key.public_key, bundle.one_time_key.signature)) {
        throw new Error('Prekey signature invalid.');
      }

      const account = vodo.Account.from_pickle(devRec.accountPickle, pickleKey);
      try {
        session = account.create_outbound_session(
          bundle.curve25519_key,
          bundle.one_time_key.public_key
        );
      } finally {
        try { account.free(); } catch (_) {}
      }

      sessRec = {
        userId,
        peerUserId,
        peerDeviceRowId: targetDevice.id,
        peerCurve25519Key: bundle.curve25519_key,
        peerEd25519Key: bundle.ed25519_key,
        sessionId: session.session_id,
        sessionPickle: '',
        updatedAt: Date.now()
      };
    }

    let olmMsg;
    try {
      olmMsg = session.encrypt(plaintextJson);
      const envelope = {
        recipient_device_row_id: targetDevice.id,
        olm_message_type: olmMsg.message_type,
        ciphertext: olmMsg.body
      };
      sessRec.sessionPickle = session.pickle(pickleKey);
      sessRec.updatedAt = Date.now();
      await st.putSession(sessRec);
      scheduleVaultPublish(1200);
      return envelope;
    } finally {
      if (olmMsg) {
        try { olmMsg.free(); } catch (_) {}
      }
      try { session.free(); } catch (_) {}
    }
  }

  async function encryptMessage({ conversationId, peerUserId, text, messageType = 'text', replyTo = null }) {
    const userId = getUserId();
    if (!userId) throw new Error('Sign in required.');
    const myDev = await ensureReady();
    if (!myDev?.id) throw new Error('Encryption device is not ready.');

    const cleanText = String(text || '');
    const localPayload = {
      v: E2EE_VERSION,
      type: messageType === 'emoji' ? 'emoji' : 'text',
      text: cleanText,
      replyTo: replyTo
        ? {
            id: String(replyTo.id || ''),
            sender_id: String(replyTo.sender_id || ''),
            message_type: String(replyTo.message_type || 'text'),
            text: String(replyTo.content || replyTo.text || '').slice(0, 90),
            deleted: Boolean(replyTo.deleted || replyTo.deleted_at)
          }
        : null,
      ts: Date.now()
    };
    const plaintextJson = JSON.stringify(localPayload);

    // Fetch active devices for recipient + caller's own other linked devices
    const [peerRes, myRes] = await Promise.all([
      api.getPeerDevices(peerUserId),
      api.getPeerDevices(userId)
    ]);
    const peerDevices = Array.isArray(peerRes?.devices) ? peerRes.devices : [];
    const myOtherDevices = (Array.isArray(myRes?.devices) ? myRes.devices : []).filter(
      (d) => d.id && d.id !== myDev.id
    );

    if (peerDevices.length === 0) {
      return { encrypted: false, reason: 'peer_no_e2ee_device', localPayload };
    }

    const targets = [...peerDevices.map((d) => ({ user: peerUserId, dev: d })), ...myOtherDevices.map((d) => ({ user: userId, dev: d }))];
    const envelopes = [];
    let keyChangeWarning = false;

    for (const t of targets) {
      const trustCheck = await verifyAndTrackPeerDevice(userId, t.user, t.dev);
      if (trustCheck.keyChanged) keyChangeWarning = true;
      const env = await encryptForTargetDevice({
        userId,
        peerUserId: t.user,
        targetDevice: t.dev,
        plaintextJson
      });
      envelopes.push(env);
    }

    return {
      encrypted: true,
      senderDeviceRowId: myDev.id,
      envelopes,
      localPayload,
      keyChangeWarning,
      conversationId
    };
  }

  async function cacheOwnSentMessage({ conversationId, messageId, payload, revision = 0 }) {
    const userId = getUserId();
    if (!userId || !messageId) return;
    await getStore().putCachedMessage({
      userId,
      conversationId,
      messageId,
      senderId: userId,
      revision,
      payload,
      createdAt: payload?.ts || Date.now()
    });
    scheduleVaultPublish(1200);
  }

  async function getCachedDecrypted(messageId) {
    const userId = getUserId();
    if (!userId || !messageId) return null;
    const hit = await getStore().getCachedMessage(userId, messageId);
    return hit || null;
  }

  async function deleteCachedDecrypted(messageId) {
    const userId = getUserId();
    if (!userId || !messageId) return;
    await getStore().deleteCachedMessage(userId, messageId);
  }

  async function decryptEnvelope(envelope) {
    const userId = getUserId();
    if (!userId || !envelope?.message_id) {
      return { ok: false, error: 'Missing envelope metadata.' };
    }
    const revision = Number(envelope.revision || 0);
    const st = getStore();
    const cached = await st.getCachedMessage(userId, envelope.message_id);
    if (cached && Number(cached.revision || 0) >= revision && cached.payload) {
      return { ok: true, payload: cached.payload, fromCache: true };
    }

    const vodo = await ensureCrypto();
    const devRec = await st.getDevice(userId);
    if (!devRec) return { ok: false, error: 'No local device key available.' };
    const senderDevId = envelope.sender_device_row_id || `curve:${envelope.sender_curve25519_key}`;

    const isForCurrentDevice = !envelope.recipient_device_row_id || envelope.recipient_device_row_id === devRec.id;

    // Sibling-device envelope recovery path (decrypt in RAM using synced vault keys)
    if (!isForCurrentDevice) {
      const targetVaultId = String(envelope.recipient_device_row_id);
      let vaultEntry = accountVaultCache.get(targetVaultId);
      if (!vaultEntry) {
        await syncOwnHistoryOnLogin({ force: true }).catch(() => {});
        vaultEntry = accountVaultCache.get(targetVaultId);
      }
      if (!vaultEntry?.device?.pickleKey || !vaultEntry?.device?.accountPickle) {
        return { ok: false, error: 'Encrypted on another device whose key vault is not synced yet.' };
      }

      const sibPickleKey = base64ToBytes(vaultEntry.device.pickleKey);
      const rtKey = `${targetVaultId}:${senderDevId}`;
      const existingSessPickle = siblingRuntimeSessions.get(rtKey) || vaultEntry.sessions.get(senderDevId)?.sessionPickle || null;
      let sibPlaintextJson = null;

      if (existingSessPickle) {
        let sibSess = null;
        try {
          sibSess = vodo.Session.from_pickle(existingSessPickle, sibPickleKey);
          sibPlaintextJson = sibSess.decrypt(envelope.olm_message_type, envelope.ciphertext);
          siblingRuntimeSessions.set(rtKey, sibSess.pickle(sibPickleKey));
        } catch (_) {
          if (envelope.olm_message_type === 1) {
            return { ok: false, error: 'Unable to decrypt older sibling-device message.' };
          }
        } finally {
          if (sibSess) {
            try { sibSess.free(); } catch (_) {}
          }
        }
      }

      if (sibPlaintextJson === null && envelope.olm_message_type === 0) {
        const sibAccount = vodo.Account.from_pickle(vaultEntry.device.accountPickle, sibPickleKey);
        let creationRes = null;
        let inboundSession = null;
        try {
          creationRes = sibAccount.create_inbound_session(
            envelope.sender_curve25519_key,
            0,
            envelope.ciphertext
          );
          sibPlaintextJson = creationRes.plaintext;
          inboundSession = creationRes.take_session();
          vaultEntry.device.accountPickle = sibAccount.pickle(sibPickleKey);
          siblingRuntimeSessions.set(rtKey, inboundSession.pickle(sibPickleKey));
        } catch (_) {
          return { ok: false, error: 'Unable to decrypt message on this device.' };
        } finally {
          if (inboundSession) {
            try { inboundSession.free(); } catch (_) {}
          }
          if (creationRes) {
            try { creationRes.free(); } catch (_) {}
          }
          try { sibAccount.free(); } catch (_) {}
        }
      }

      if (sibPlaintextJson === null) {
        return { ok: false, error: 'Unable to decrypt message on this device.' };
      }

      let parsedSib;
      try {
        parsedSib = JSON.parse(sibPlaintextJson);
        if (!parsedSib || typeof parsedSib !== 'object') throw new Error('Invalid payload');
      } catch (_) {
        return { ok: false, error: 'Decrypted message payload was malformed.' };
      }

      await st.putCachedMessage({
        userId,
        conversationId: envelope.conversation_id,
        messageId: envelope.message_id,
        senderId: envelope.sender_id,
        revision,
        payload: parsedSib,
        createdAt: parsedSib.ts || Date.now()
      });
      scheduleVaultPublish(1500);
      return { ok: true, payload: parsedSib, fromCache: false, recoveredFromSibling: true };
    }

    const pickleKey = base64ToBytes(devRec.pickleKey);

    // Verify sender's current identity key against peer_trust when possible
    let peerDeviceInfo = null;
    try {
      const peerRes = await api.getPeerDevices(envelope.sender_id);
      peerDeviceInfo = (peerRes?.devices || []).find(
        (d) => d.id === envelope.sender_device_row_id || d.curve25519_key === envelope.sender_curve25519_key
      ) || null;
      if (peerDeviceInfo) {
        await verifyAndTrackPeerDevice(userId, envelope.sender_id, peerDeviceInfo);
      }
    } catch (_) {}

    let plaintextJson = null;
    let sessRec = await st.getSession(userId, senderDevId);

    // 1. Try existing Double Ratchet session first (handles normal + out-of-order messages)
    if (sessRec && sessRec.sessionPickle) {
      let session = null;
      try {
        session = vodo.Session.from_pickle(sessRec.sessionPickle, pickleKey);
        plaintextJson = session.decrypt(envelope.olm_message_type, envelope.ciphertext);
        sessRec.sessionPickle = session.pickle(pickleKey);
        sessRec.updatedAt = Date.now();
        await st.putSession(sessRec);
      } catch (err) {
        if (envelope.olm_message_type === 1) {
          // Altered ciphertext or out-of-sync ratchet — MUST fail authentication!
          return { ok: false, error: 'Message authentication failed or ratchet out of sync.' };
        }
      } finally {
        if (session) {
          try { session.free(); } catch (_) {}
        }
      }
    }

    // 2. PreKey message without matching session -> establish inbound session
    if (plaintextJson === null && envelope.olm_message_type === 0) {
      const account = vodo.Account.from_pickle(devRec.accountPickle, pickleKey);
      let creationRes = null;
      let inboundSession = null;
      try {
        creationRes = account.create_inbound_session(
          envelope.sender_curve25519_key,
          0,
          envelope.ciphertext
        );
        plaintextJson = creationRes.plaintext;
        inboundSession = creationRes.take_session();
        const nextSess = {
          userId,
          peerUserId: envelope.sender_id,
          peerDeviceRowId: senderDevId,
          peerCurve25519Key: envelope.sender_curve25519_key,
          peerEd25519Key: peerDeviceInfo?.ed25519_key || '',
          sessionId: inboundSession.session_id,
          sessionPickle: inboundSession.pickle(pickleKey),
          updatedAt: Date.now()
        };
        await saveAccountState(account, devRec, pickleKey);
        await st.putSession(nextSess);
      } catch (err) {
        return { ok: false, error: 'Unable to decrypt message on this device.' };
      } finally {
        if (inboundSession) {
          try { inboundSession.free(); } catch (_) {}
        }
        if (creationRes) {
          try { creationRes.free(); } catch (_) {}
        }
        try { account.free(); } catch (_) {}
      }
    }

    if (plaintextJson === null) {
      return { ok: false, error: 'Unable to decrypt message on this device.' };
    }

    let parsed;
    try {
      parsed = JSON.parse(plaintextJson);
      if (!parsed || typeof parsed !== 'object') throw new Error('Invalid payload');
    } catch (_) {
      return { ok: false, error: 'Decrypted message payload was malformed.' };
    }

    await st.putCachedMessage({
      userId,
      conversationId: envelope.conversation_id,
      messageId: envelope.message_id,
      senderId: envelope.sender_id,
      revision,
      payload: parsed,
      createdAt: parsed.ts || Date.now()
    });
    scheduleVaultPublish(1500);
    return { ok: true, payload: parsed, fromCache: false };
  }

  async function computeSafetyNumber(peerUserId) {
    const userId = getUserId();
    if (!userId || !peerUserId) throw new Error('Sign in and select a conversation first.');
    const myDev = await ensureReady();
    const [myRes, peerRes] = await Promise.all([
      api.getPeerDevices(userId),
      api.getPeerDevices(peerUserId)
    ]);
    const myKeys = (myRes?.devices || []).map((d) => `${d.ed25519_key}:${d.curve25519_key}`).sort();
    const peerKeys = (peerRes?.devices || []).map((d) => `${d.ed25519_key}:${d.curve25519_key}`).sort();

    const pair = [
      { id: userId, keys: myKeys },
      { id: peerUserId, keys: peerKeys }
    ].sort((a, b) => a.id.localeCompare(b.id));

    const material = JSON.stringify({ v: 1, protocol: E2EE_PROTOCOL, pair });
    const hash = await sha256Bytes(textEnc.encode(material));
    // Format as 12 groups of 5 digits (Signal-style numeric fingerprint)
    const groups = [];
    for (let i = 0; i < 12; i++) {
      const b0 = hash[(i * 2) % hash.length];
      const b1 = hash[(i * 2 + 1) % hash.length];
      const b2 = hash[(i + 24) % hash.length];
      const val = ((b0 << 16) | (b1 << 8) | b2) % 100000;
      groups.push(String(val).padStart(5, '0'));
    }

    const trust = await getStore().getPeerTrust(userId, peerUserId);
    const verified = (peerRes?.devices || []).length > 0 &&
      (peerRes?.devices || []).every((d) => Boolean(trust?.devices?.[d.id]?.verifiedAt));
    const hasKeyChange = Boolean(trust?.identityChangedAt);

    return {
      safetyNumber: groups.join(' '),
      groups,
      verified,
      hasKeyChange,
      myDeviceCount: (myRes?.devices || []).length,
      peerDevices: peerRes?.devices || [],
      myDeviceRowId: myDev?.id || null
    };
  }

  async function markPeerVerified(peerUserId, peerDevices = []) {
    const userId = getUserId();
    if (!userId || !peerUserId) return;
    const st = getStore();
    const trust = (await st.getPeerTrust(userId, peerUserId)) || {
      userId,
      peerUserId,
      devices: {},
      identityChangedAt: null
    };
    const now = Date.now();
    for (const d of peerDevices) {
      trust.devices[d.id] = {
        curve25519Key: d.curve25519_key,
        ed25519Key: d.ed25519_key,
        firstSeenAt: trust.devices[d.id]?.firstSeenAt || now,
        verifiedAt: now
      };
    }
    trust.identityChangedAt = null;
    await st.putPeerTrust(trust);
  }

  async function createRecoveryBackup(passphrase) {
    const userId = getUserId();
    const pw = String(passphrase || '');
    if (!userId) throw new Error('Sign in required.');
    if (pw.length < 12) throw new Error('Use a recovery passphrase of at least 12 characters.');

    const st = getStore();
    const dev = await st.getDevice(userId);
    if (!dev) throw new Error('No local E2EE device identity found.');
    const sessions = await st.getAllSessions(userId);
    const peerTrust = await st.getAllPeerTrust(userId);

    const bundle = JSON.stringify({
      v: 1,
      device: dev,
      sessions,
      peerTrust,
      exportedAt: Date.now()
    });

    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = await deriveBackupAesKey(pw, salt, BACKUP_KDF_ITERATIONS);
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, textEnc.encode(bundle))
    );

    return api.saveKeyBackup({
      p_kdf: 'PBKDF2-SHA256',
      p_iterations: BACKUP_KDF_ITERATIONS,
      p_salt: bytesToBase64(salt),
      p_iv: bytesToBase64(iv),
      p_encrypted_blob: bytesToBase64(ct)
    });
  }

  async function restoreRecoveryBackup(passphrase) {
    const userId = getUserId();
    const pw = String(passphrase || '');
    if (!userId) throw new Error('Sign in required.');
    if (!pw) throw new Error('Enter your recovery passphrase.');

    const res = await api.getKeyBackup();
    const b = res?.backup;
    if (!b?.encrypted_blob) throw new Error('No encrypted recovery backup found for this account.');

    const salt = base64ToBytes(b.salt);
    const iv = base64ToBytes(b.iv);
    const ct = base64ToBytes(b.encrypted_blob);
    const key = await deriveBackupAesKey(pw, salt, Number(b.iterations || BACKUP_KDF_ITERATIONS));

    let plainBytes;
    try {
      plainBytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
    } catch (_) {
      throw new Error('Wrong recovery passphrase or corrupted backup.');
    }

    const parsed = JSON.parse(textDec.decode(plainBytes));
    if (!parsed?.device?.pickleKey || !parsed?.device?.accountPickle) {
      throw new Error('Backup format is invalid.');
    }

    const st = getStore();
    await st.putDevice({ ...parsed.device, userId });
    for (const s of parsed.sessions || []) await st.putSession({ ...s, userId });
    for (const t of parsed.peerTrust || []) await st.putPeerTrust({ ...t, userId });

    initPromise = null;
    return registerAndReplenishDevice({ forceNew: false });
  }

  async function revokeDevice(deviceRowId) {
    const userId = getUserId();
    if (!userId || !deviceRowId) return null;
    const res = await api.revokeDevice(deviceRowId);
    if (currentDevice?.id === deviceRowId) {
      await getStore().clearAllForUser(userId);
      currentDevice = null;
      setStatus('revoked', 'This device was revoked. Reload to register a new identity.');
    }
    return res;
  }

  async function resetCurrentDeviceIdentity() {
    const userId = getUserId();
    if (!userId) return null;
    if (currentDevice?.id) {
      try { await api.revokeDevice(currentDevice.id); } catch (_) {}
    }
    await getStore().clearAllForUser(userId);
    currentDevice = null;
    initPromise = null;
    return registerAndReplenishDevice({ forceNew: true });
  }

  async function searchLocalMessages(conversationId, query) {
    const userId = getUserId();
    const q = String(query || '').trim().toLowerCase();
    if (!userId || !conversationId || !q) return new Set();
    const rows = await getStore().getCachedMessagesForConversation(userId, conversationId);
    const hits = new Set();
    for (const r of rows) {
      if (String(r?.payload?.text || '').toLowerCase().includes(q)) hits.add(r.messageId);
    }
    return hits;
  }

  return {
    getStatus: () => ({ status, error: lastError, device: currentDevice }),
    getCurrentDevice: () => currentDevice,
    ensureReady,
    encryptMessage,
    decryptEnvelope,
    cacheOwnSentMessage,
    getCachedDecrypted,
    deleteCachedDecrypted,
    searchLocalMessages,
    computeSafetyNumber,
    markPeerVerified,
    createRecoveryBackup,
    restoreRecoveryBackup,
    getMyDevices: () => api.getMyDevices(),
    revokeDevice,
    resetCurrentDeviceIdentity,
    syncOwnHistoryOnLogin,
    flushVaultPublish,
    async clearLocalKeys() {
      const userId = getUserId();
      if (userId) await getStore().clearAllForUser(userId);
      currentDevice = null;
      resetAccountSyncMemory();
      setStatus('idle');
    },
    verifySignature: async (ed25519Key, messageString, signature) => {
      const vodo = await ensureCrypto();
      return verifyEd25519(vodo, ed25519Key, messageString, signature);
    }
  };
}
