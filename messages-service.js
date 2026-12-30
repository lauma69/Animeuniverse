// ============================================================================
// ANIME UNIVERSE — Direct Messaging Backend Service & Dynamic Emoji Folders
// Strictly database-conserving, secure, zero mock data:
//   - All DB calls execute authenticated Supabase RPCs (RLS + auth.uid())
//   - Dynamic `emoji/<character>/` discovery across Storage buckets (0 hardcoding)
//   - Private `dm_media` Storage upload w/ progress, cancel & signed URL cache
//   - Multiplexed Realtime WebSocket (DB changes + ephemeral typing Broadcast
//     + Realtime Presence + throttled single-row user_presence)
// ============================================================================

const EMOJI_FOLDERS_CACHE_KEY = 'au_dm_emoji_folders_v1';
const EMOJI_FOLDER_ITEMS_PREFIX = 'au_dm_emoji_folder_items_v1_';
const EMOJI_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const EMOJI_BLOB_CACHE_NAME = 'au-emoji-folder-cache-v1';
const EMOJI_BUCKET_CANDIDATES = ['community_emojis', 'community-emojis', 'emoji', 'emojis'];
const ALLOWED_IMAGE_EXT_RE = /\.(webp|png|gif|jpe?g|apng)$/i;
const ALLOWED_UPLOAD_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export function makeClientNonce() {
  try {
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch (_) {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function isSafeHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

export function isSafeHttpsUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

export function slugFromStoragePath(path) {
  const file = String(path || '').replace(/^.*\//, '');
  const base = file.replace(/\.[^.]+$/, '');
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return slug ? slug.slice(0, 64) : `emoji_${Math.abs(file.length)}`;
}

function deterministicFolderKey(bucket, folder) {
  // Pure deterministic key matching Storage bucket + folder without exposing labels
  return `${encodeURIComponent(bucket)}::${encodeURIComponent(folder)}`;
}

function chooseRepresentativeFile(files) {
  const preferredRe = /^(cover|main|icon|default|rep|avatar|thumb|preview)\./i;
  const firstNumRe = /^(0?1|a)\./i;
  const valid = (files || [])
    .filter((f) => f && f.name && !f.name.startsWith('.') && ALLOWED_IMAGE_EXT_RE.test(f.name))
    .sort((a, b) => {
      const aScore = preferredRe.test(a.name) ? 0 : firstNumRe.test(a.name) ? 1 : 2;
      const bScore = preferredRe.test(b.name) ? 0 : firstNumRe.test(b.name) ? 1 : 2;
      if (aScore !== bScore) return aScore - bScore;
      return a.name.localeCompare(b.name);
    });
  return valid[0] || null;
}

export function createMessagesService(bridge) {
  const signedUrlCache = new Map(); // storagePath -> { url, expiresAt }
  const emojiUrlCache = new Map();  // emojiIdOrPath -> public/object URL
  const emojiPathById = new Map();  // emojiId -> { bucket_name, storage_path, mime_type }
  let emojiFoldersPromise = null;
  let emojiFoldersMem = null;
  const emojiFolderItemsMem = new Map(); // folderKey -> items[]

  function buildPublicStorageUrl(bucketName, storagePath) {
    const base = bridge.getVaultBaseUrl();
    const bucket = encodeURIComponent(bucketName || 'community_emojis');
    const cleanPath = String(storagePath || '')
      .replace(/^\/+/, '')
      .split('/')
      .map((s) => encodeURIComponent(s))
      .join('/');
    return `${base}/storage/v1/object/public/${bucket}/${cleanPath}`;
  }

  function registerEmojiMeta(item) {
    if (!item?.id || !item?.storage_path) return;
    const id = String(item.id).trim().toLowerCase();
    const url = buildPublicStorageUrl(item.bucket_name, item.storage_path);
    emojiPathById.set(id, {
      id,
      bucket_name: item.bucket_name,
      storage_path: item.storage_path,
      mime_type: item.mime_type || 'image/webp',
      url
    });
    if (!emojiUrlCache.has(id)) emojiUrlCache.set(id, url);
    // Also register in app's shared EmojiCacheManager if present
    if (bridge.EmojiCacheManager && typeof bridge.EmojiCacheManager.byId?.set === 'function') {
      if (!bridge.EmojiCacheManager.byId.has(id)) {
        bridge.EmojiCacheManager.byId.set(id, {
          id,
          bucket_name: item.bucket_name,
          storage_path: item.storage_path,
          file_name: item.file_name || item.storage_path.replace(/^.*\//, ''),
          mime_type: item.mime_type || 'image/webp',
          usage_count: 0,
          score: 0,
          url
        });
      }
    }
  }

  function hydrateEmojiCachesFromStorage() {
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(EMOJI_FOLDER_ITEMS_PREFIX)) continue;
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.emojis)) {
          parsed.emojis.forEach(registerEmojiMeta);
        }
      }
      const rawFolders = localStorage.getItem(EMOJI_FOLDERS_CACHE_KEY);
      if (rawFolders) {
        const parsed = JSON.parse(rawFolders);
        if (parsed && Array.isArray(parsed.folders)) {
          parsed.folders.forEach((f) => {
            if (f?.rep_id && f?.rep_path) {
              registerEmojiMeta({
                id: f.rep_id,
                bucket_name: f.bucket_name,
                storage_path: f.rep_path,
                mime_type: f.mime_type
              });
            }
          });
        }
      }
    } catch (_) {}
  }

  hydrateEmojiCachesFromStorage();

  async function listStorageObjects(bucket, prefix = '') {
    const base = bridge.getVaultBaseUrl();
    const key = bridge.getVaultPublicKey();
    const token = bridge.getSession()?.accessToken || key;
    const res = await fetch(`${base}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        prefix,
        limit: 200,
        offset: 0,
        sortBy: { column: 'name', order: 'asc' }
      })
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  }

  async function fetchCachedImageObjectUrl(url, mimeType = 'image/webp') {
    if (!isSafeHttpsUrl(url)) return '';
    try {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(EMOJI_BLOB_CACHE_NAME);
        const hit = await cache.match(url);
        if (hit && hit.ok) {
          const blob = await hit.blob();
          return URL.createObjectURL(blob.type?.startsWith('image/') ? blob : new Blob([blob], { type: mimeType }));
        }
        const net = await fetch(url, { mode: 'cors', cache: 'force-cache' });
        if (!net.ok) return url;
        const buf = await net.arrayBuffer();
        const ct = net.headers.get('content-type') || mimeType;
        cache.put(
          url,
          new Response(buf, {
            status: 200,
            headers: {
              'Content-Type': ct.startsWith('image/') ? ct : mimeType,
              'Cache-Control': 'public, max-age=31536000, immutable'
            }
          })
        ).catch(() => {});
        return URL.createObjectURL(new Blob([buf], { type: ct.startsWith('image/') ? ct : mimeType }));
      }
    } catch (_) {}
    return url;
  }

  // -------------------------------------------------------------------------
  // DYNAMIC CHARACTER EMOJI FOLDER DISCOVERY (`emoji/<character>/`)
  // Zero hardcoded character names, folder names, or counts.
  // -------------------------------------------------------------------------
  async function loadEmojiCharacterFolders(force = false) {
    if (!force && emojiFoldersMem && emojiFoldersMem.length > 0) return emojiFoldersMem;
    if (!force) {
      try {
        const raw = localStorage.getItem(EMOJI_FOLDERS_CACHE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.folders) && parsed.folders.length > 0 && Date.now() - Number(parsed.at || 0) < EMOJI_CACHE_TTL_MS) {
            parsed.folders.forEach((f) => {
              registerEmojiMeta({
                id: f.rep_id,
                bucket_name: f.bucket_name,
                storage_path: f.rep_path,
                mime_type: f.mime_type
              });
            });
            emojiFoldersMem = parsed.folders;
            return emojiFoldersMem;
          }
        }
      } catch (_) {}
    }

    if (emojiFoldersPromise && !force) return emojiFoldersPromise;
    emojiFoldersPromise = (async () => {
      let folders = [];
      // 1) Primary: single lightweight SECURITY DEFINER RPC scanning storage.objects
      try {
        const rpc = await bridge.supabaseRequest('/rest/v1/rpc/get_emoji_character_folders', 'POST', {});
        if (rpc && Array.isArray(rpc.folders) && rpc.folders.length > 0) {
          folders = rpc.folders.map((f) => ({
            folder_key: f.folder_key,
            bucket_name: f.bucket_name,
            rep_id: f.rep_id,
            rep_path: f.rep_path,
            mime_type: f.mime_type || 'image/webp',
            url: buildPublicStorageUrl(f.bucket_name, f.rep_path),
            source: 'rpc'
          }));
        }
      } catch (_) {}

      // 2) Fallback: Direct Storage folder discovery across `emoji/` in candidate buckets
      if (!folders.length) {
        for (const bucket of EMOJI_BUCKET_CANDIDATES) {
          try {
            const prefix = bucket.toLowerCase() === 'emoji' ? '' : 'emoji/';
            const entries = await listStorageObjects(bucket, prefix);
            // Subfolders in Supabase Storage list have metadata === null (or id === null)
            const subDirs = entries.filter((e) => e && e.name && !e.name.startsWith('.') && (!e.metadata || e.id === null));
            if (subDirs.length === 0) continue;

            for (const dir of subDirs) {
              const dirPath = `${prefix}${dir.name}`;
              const files = await listStorageObjects(bucket, `${dirPath}/`);
              const rep = chooseRepresentativeFile(files);
              if (!rep) continue;
              const repPath = `${dirPath}/${rep.name}`;
              folders.push({
                folder_key: deterministicFolderKey(bucket, dirPath),
                bucket_name: bucket,
                storage_prefix: `${dirPath}/`,
                rep_id: slugFromStoragePath(repPath),
                rep_path: repPath,
                mime_type: rep.metadata?.mimetype || 'image/webp',
                url: buildPublicStorageUrl(bucket, repPath),
                source: 'storage'
              });
            }
            if (folders.length > 0) break;
          } catch (_) {}
        }
      }

      folders.forEach((f) => {
        registerEmojiMeta({
          id: f.rep_id,
          bucket_name: f.bucket_name,
          storage_path: f.rep_path,
          mime_type: f.mime_type
        });
      });

      emojiFoldersMem = folders;
      try {
        localStorage.setItem(EMOJI_FOLDERS_CACHE_KEY, JSON.stringify({ at: Date.now(), folders }));
      } catch (_) {}
      emojiFoldersPromise = null;
      return folders;
    })();
    return emojiFoldersPromise;
  }

  async function loadEmojiFolderItems(folder, force = false) {
    if (!folder?.folder_key) return [];
    const fk = folder.folder_key;
    if (!force && emojiFolderItemsMem.has(fk)) return emojiFolderItemsMem.get(fk);

    const cacheKey = `${EMOJI_FOLDER_ITEMS_PREFIX}${fk}`;
    if (!force) {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.emojis) && Date.now() - Number(parsed.at || 0) < EMOJI_CACHE_TTL_MS) {
            parsed.emojis.forEach(registerEmojiMeta);
            emojiFolderItemsMem.set(fk, parsed.emojis);
            return parsed.emojis;
          }
        }
      } catch (_) {}
    }

    let items = [];
    if (folder.source === 'rpc') {
      try {
        const rpc = await bridge.supabaseRequest('/rest/v1/rpc/get_emoji_folder_items', 'POST', {
          p_folder_key: fk,
          p_bucket_name: folder.bucket_name || null
        });
        if (rpc && Array.isArray(rpc.emojis)) {
          items = rpc.emojis.map((em) => ({
            ...em,
            url: buildPublicStorageUrl(em.bucket_name || folder.bucket_name, em.storage_path)
          }));
        }
      } catch (_) {}
    }

    if (!items.length && folder.storage_prefix) {
      try {
        const files = await listStorageObjects(folder.bucket_name, folder.storage_prefix);
        items = files
          .filter((f) => f && f.name && !f.name.startsWith('.') && ALLOWED_IMAGE_EXT_RE.test(f.name))
          .map((f) => {
            const storagePath = `${folder.storage_prefix}${f.name}`;
            return {
              id: slugFromStoragePath(storagePath),
              bucket_name: folder.bucket_name,
              storage_path: storagePath,
              file_name: f.name,
              mime_type: f.metadata?.mimetype || 'image/webp',
              url: buildPublicStorageUrl(folder.bucket_name, storagePath)
            };
          });
      } catch (_) {}
    }

    items.forEach(registerEmojiMeta);
    emojiFolderItemsMem.set(fk, items);
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), emojis: items }));
    } catch (_) {}
    return items;
  }

  function resolveEmojiUrl(emojiId) {
    const id = String(emojiId || '').trim().toLowerCase();
    if (!id) return '';
    if (emojiUrlCache.has(id)) return emojiUrlCache.get(id);
    if (bridge.EmojiCacheManager?.objectUrls?.has(id)) {
      const objUrl = bridge.EmojiCacheManager.objectUrls.get(id);
      if (objUrl) return objUrl;
    }
    const meta =
      bridge.EmojiCacheManager?.getById?.(id) ||
      bridge.EmojiCacheManager?.byId?.get?.(id) ||
      emojiPathById.get(id);
    if (meta?.url) {
      emojiUrlCache.set(id, meta.url);
      return meta.url;
    }
    if (meta?.storage_path) {
      const url = buildPublicStorageUrl(meta.bucket_name, meta.storage_path);
      emojiUrlCache.set(id, url);
      return url;
    }
    return '';
  }

  // -------------------------------------------------------------------------
  // PRIVATE `dm_media` UPLOAD & SIGNED URL CACHE (ZERO BINARIES IN POSTGRES)
  // -------------------------------------------------------------------------
  function validateImageFile(file) {
    if (!file) return 'No file selected.';
    if (!ALLOWED_UPLOAD_MIMES.has(file.type)) {
      return 'Only JPEG, PNG, WebP, or GIF images are supported.';
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return 'Image must be 5 MB or smaller.';
    }
    return '';
  }

  function uploadDmImage({ conversationId, file, onProgress }) {
    const uid = bridge.getSession()?.userId;
    const token = bridge.getSession()?.accessToken;
    if (!uid || !token) return { promise: Promise.reject(new Error('Sign in to upload images.')), abort: () => {} };

    const validationError = validateImageFile(file);
    if (validationError) return { promise: Promise.reject(new Error(validationError)), abort: () => {} };

    const extMap = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
    const ext = extMap[file.type] || 'webp';
    const path = `${conversationId}/${uid}/${makeClientNonce()}.${ext}`;
    const url = `${bridge.getVaultBaseUrl()}/storage/v1/object/dm_media/${path}`;

    const xhr = new XMLHttpRequest();
    const promise = new Promise((resolve, reject) => {
      xhr.open('POST', url, true);
      xhr.setRequestHeader('apikey', bridge.getVaultPublicKey());
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Content-Type', file.type);
      xhr.setRequestHeader('Cache-Control', '3600');
      xhr.setRequestHeader('x-upsert', 'false');

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && typeof onProgress === 'function') {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ storagePath: path });
        } else {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error while uploading image.'));
      xhr.onabort = () => reject(new Error('Upload cancelled.'));
      xhr.send(file);
    });

    return { promise, abort: () => xhr.abort() };
  }

  async function resolveDmMediaUrl(storagePath) {
    const clean = String(storagePath || '').trim();
    if (!clean) return '';
    if (isSafeHttpsUrl(clean)) return clean;

    const cached = signedUrlCache.get(clean);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.url;

    const base = bridge.getVaultBaseUrl();
    const key = bridge.getVaultPublicKey();
    const token = bridge.getSession()?.accessToken;
    if (!token) return '';

    const encodedPath = clean.split('/').map(encodeURIComponent).join('/');
    const res = await fetch(`${base}/storage/v1/object/sign/dm_media/${encodedPath}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ expiresIn: 3600 })
    });
    if (!res.ok) return '';
    const data = await res.json();
    const signed = data?.signedURL ? `${base}/storage/v1${data.signedURL}` : '';
    if (signed) {
      signedUrlCache.set(clean, { url: signed, expiresAt: Date.now() + 3600_000 });
    }
    return signed;
  }

  // -------------------------------------------------------------------------
  // DM DATABASE RPCS
  // -------------------------------------------------------------------------
  const rpc = (name, params = {}) => bridge.supabaseRequest(`/rest/v1/rpc/${name}`, 'POST', params);

  return {
    fetchInbox: ({ includeArchived = false, search = '', limit = 50 } = {}) =>
      rpc('get_dm_inbox', { p_include_archived: includeArchived, p_search: search, p_limit: limit }),

    searchUsers: (query = '', limit = 20) =>
      rpc('search_dm_users', { p_query: query, p_limit: limit }),

    openOrCreateDm: (targetUserId) =>
      rpc('open_or_create_dm', { p_target_user_id: targetUserId }),

    respondRequest: (conversationId, action) =>
      rpc('respond_dm_request', { p_conversation_id: conversationId, p_action: action }),

    fetchMessages: ({
      conversationId,
      limit = 40,
      beforeCreatedAt = null,
      beforeId = null,
      search = '',
      mediaFilter = null,
      fromUserId = null
    }) =>
      rpc('get_dm_messages', {
        p_conversation_id: conversationId,
        p_limit: limit,
        p_before_created_at: beforeCreatedAt,
        p_before_id: beforeId,
        p_search: search,
        p_media_filter: mediaFilter || null,
        p_from_user_id: fromUserId || null
      }),

    sendMessage: ({
      conversationId,
      messageType = 'text',
      content = '',
      mediaPath = null,
      animeId = null,
      replyToId = null,
      clientNonce = makeClientNonce()
    }) =>
      rpc('send_dm_message', {
        p_conversation_id: conversationId,
        p_message_type: messageType,
        p_content: content,
        p_media_path: mediaPath,
        p_anime_id: animeId,
        p_reply_to_id: replyToId,
        p_client_nonce: clientNonce
      }),

    editMessage: (messageId, content) =>
      rpc('edit_dm_message', { p_message_id: messageId, p_content: content }),

    deleteMessage: (messageId) =>
      rpc('delete_dm_message', { p_message_id: messageId }),

    togglePin: (messageId) =>
      rpc('toggle_dm_pin', { p_message_id: messageId }),

    toggleReaction: (messageId, emoji) =>
      rpc('toggle_dm_reaction', { p_message_id: messageId, p_emoji: emoji }),

    markRead: (conversationId, lastMessageId = null) =>
      rpc('mark_dm_read', { p_conversation_id: conversationId, p_last_message_id: lastMessageId }),

    updateParticipantState: ({
      conversationId,
      pinned = null,
      archived = null,
      muteMinutes = null,
      manualUnread = null,
      deleteFromInbox = null,
      clearHistory = null
    }) =>
      rpc('update_dm_participant_state', {
        p_conversation_id: conversationId,
        p_pinned: pinned,
        p_archived: archived,
        p_mute_minutes: muteMinutes,
        p_manual_unread: manualUnread,
        p_delete_from_inbox: deleteFromInbox,
        p_clear_history: clearHistory
      }),

    updatePresence: (isOnline = true) =>
      rpc('update_user_presence', { p_is_online: isOnline }).catch(() => {}),

    getPrivacySettings: () => rpc('get_dm_privacy_settings', {}),

    updatePrivacySettings: (patch = {}) =>
      rpc('update_dm_privacy_settings', {
        p_dm_permission: patch.dm_permission ?? null,
        p_show_online_status: patch.show_online_status ?? null,
        p_show_last_seen: patch.show_last_seen ?? null,
        p_show_read_receipts: patch.show_read_receipts ?? null,
        p_show_typing_indicator: patch.show_typing_indicator ?? null
      }),

    toggleBlockUser: (targetUserId) =>
      rpc('toggle_feed_chat_block', { p_target_user_id: targetUserId }),

    report: ({ reportedUserId, messageId = null, reason }) =>
      rpc('report_dm', {
        p_reported_user_id: reportedUserId,
        p_message_id: messageId,
        p_reason: reason
      }),

    // Storage & Emoji Folders
    loadEmojiCharacterFolders,
    loadEmojiFolderItems,
    hydrateEmojiCachesFromStorage,
    resolveEmojiUrl,
    fetchCachedImageObjectUrl,
    validateImageFile,
    uploadDmImage,
    resolveDmMediaUrl,
    clearEmojiCache() {
      emojiFoldersMem = null;
      emojiFolderItemsMem.clear();
      try {
        localStorage.removeItem(EMOJI_FOLDERS_CACHE_KEY);
      } catch (_) {}
    },

    // E2EE Device, Prekey, Envelope & Zero-Knowledge Backup RPCs
    registerDevice: (params) =>
      rpc('register_dm_device', {
        p_device_id: params.device_id,
        p_device_label: params.device_label,
        p_platform: params.platform,
        p_curve25519_key: params.curve25519_key,
        p_ed25519_key: params.ed25519_key,
        p_identity_signature: params.identity_signature,
        p_fallback_key_id: params.fallback_key_id ?? null,
        p_fallback_key_pub: params.fallback_key_pub ?? null,
        p_fallback_key_sig: params.fallback_key_sig ?? null
      }),

    uploadPrekeys: (params) =>
      rpc('upload_dm_prekeys', {
        p_device_row_id: params.device_row_id,
        p_prekeys: params.prekeys || [],
        p_fallback_key_id: params.fallback_key_id ?? null,
        p_fallback_key_pub: params.fallback_key_pub ?? null,
        p_fallback_key_sig: params.fallback_key_sig ?? null
      }),

    getMyDevices: () => rpc('get_my_dm_devices', {}),

    revokeDevice: (deviceRowId) =>
      rpc('revoke_dm_device', { p_device_row_id: deviceRowId }),

    getPeerDevices: (targetUserId) =>
      rpc('get_dm_peer_devices', { p_target_user_id: targetUserId }),

    claimPrekeyBundle: (targetUserId, targetDeviceRowId) =>
      rpc('claim_dm_prekey_bundle', {
        p_target_user_id: targetUserId,
        p_target_device_row_id: targetDeviceRowId
      }),

    sendEncryptedMessage: ({
      conversationId,
      senderDeviceRowId,
      envelopes,
      replyToId = null,
      clientNonce = makeClientNonce()
    }) =>
      rpc('send_dm_message_e2ee', {
        p_conversation_id: conversationId,
        p_sender_device_row_id: senderDeviceRowId,
        p_envelopes: envelopes,
        p_reply_to_id: replyToId,
        p_client_nonce: clientNonce
      }),

    editEncryptedMessage: ({ messageId, senderDeviceRowId, envelopes }) =>
      rpc('edit_dm_message_e2ee', {
        p_message_id: messageId,
        p_sender_device_row_id: senderDeviceRowId,
        p_envelopes: envelopes
      }),

    fetchEnvelopes: ({ conversationId, deviceRowId, messageIds }) =>
      rpc('get_dm_envelopes', {
        p_conversation_id: conversationId,
        p_device_row_id: deviceRowId,
        p_message_ids: messageIds
      }),

    fetchAccountEnvelopes: ({ conversationId, deviceRowId, messageIds }) =>
      rpc('get_dm_envelopes_for_account', {
        p_conversation_id: conversationId,
        p_device_row_id: deviceRowId,
        p_message_ids: messageIds
      }).catch(() =>
        rpc('get_dm_envelopes', {
          p_conversation_id: conversationId,
          p_device_row_id: deviceRowId,
          p_message_ids: messageIds
        })
      ),

    getOrCreateSyncSecret: () => rpc('get_or_create_dm_sync_secret', {}),

    upsertDeviceVault: ({ deviceRowId, salt, iv, encryptedBlob }) =>
      rpc('upsert_dm_device_vault', {
        p_device_row_id: deviceRowId,
        p_salt: salt,
        p_iv: iv,
        p_encrypted_blob: encryptedBlob
      }),

    getAccountRecoveryBundle: () => rpc('get_dm_account_recovery_bundle', {}),

    backfillOwnEnvelopes: ({ conversationId, senderDeviceRowId, items }) =>
      rpc('backfill_own_dm_envelopes', {
        p_conversation_id: conversationId,
        p_sender_device_row_id: senderDeviceRowId,
        p_items: items
      }),

    saveKeyBackup: (params) => rpc('save_dm_key_backup', params),
    getKeyBackup: () => rpc('get_dm_key_backup', {})
  };
}
