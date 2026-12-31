// ============================================================================
// ANIME UNIVERSE — Custom Profile Picture (PFP) Manager
// - Strict validation: JPG / JPEG / PNG / WebP, max 5 MB original + magic bytes
// - Orientation-safe interactive editor: pan/crop, zoom, rotate, circular preview
// - Browser Canvas optimization: 512x512 WebP targeting ~50-150 KB (no distortion)
// - Single Supabase bucket: `profile-pictures/<user_uuid>/pfp_<unique_id>.webp`
// - Max 3 saved PFPs via `manage-pfp` Edge Function + `public.user_pfps`
// - Zero mock data, zero service-role key, in-memory history cache per user
// ============================================================================

export const PFP_BUCKET = 'profile-pictures';
export const PFP_MAX_ORIGINAL_BYTES = 5 * 1024 * 1024; // 5 MB
export const PFP_OUTPUT_SIZE = 512;
export const PFP_TARGET_MAX_BYTES = 150 * 1024; // 150 KB target ceiling
export const PFP_HARD_UPLOAD_MAX_BYTES = 512 * 1024; // 512 KB server cap
export const PFP_MAX_SAVED = 3;

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const CACHE_TTL_MS = 5 * 60 * 1000;

export function isSafeHttpsUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean === 'null') return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

export function extractPfpStoragePath(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean === 'null') return '';
  const marker = `/storage/v1/object/public/${PFP_BUCKET}/`;
  const idx = clean.indexOf(marker);
  if (idx >= 0) {
    const rest = clean.slice(idx + marker.length).split('?')[0].split('#')[0];
    try {
      return decodeURIComponent(rest).replace(/^\/+/, '');
    } catch (_) {
      return rest.replace(/^\/+/, '');
    }
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/pfp_[A-Za-z0-9_-]{8,64}\.webp$/i.test(clean)) {
    return clean;
  }
  return '';
}

export function normalizePfpUrlForCompare(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean === 'null') return '';
  const storagePath = extractPfpStoragePath(clean);
  if (storagePath) return `pfp:${storagePath.toLowerCase()}`;
  try {
    const parsed = new URL(clean);
    return `${parsed.origin.toLowerCase()}${parsed.pathname}`;
  } catch (_) {
    return clean.split('?')[0].split('#')[0];
  }
}

export function isMatchingPfpUrl(urlA, urlB) {
  const normA = normalizePfpUrlForCompare(urlA);
  const normB = normalizePfpUrlForCompare(urlB);
  return Boolean(normA && normB && normA === normB);
}

async function fetchWithTimeout(url, init = {}, timeoutMs = 8000) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {})
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function generateUniqueId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `${Date.now().toString(36)}${rand}`;
}

export function buildImageProxyUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean || !isSafeHttpsUrl(clean)) return '';
  try {
    if (typeof window !== 'undefined' && window.location) {
      const proto = String(window.location.protocol || '');
      const origin = String(window.location.origin || '');
      if (origin && origin !== 'null' && (proto === 'http:' || proto === 'https:')) {
        return `${origin}/api/image-proxy?url=${encodeURIComponent(clean)}`;
      }
    }
  } catch (_) {}
  return `https://animeuniverse.pages.dev/api/image-proxy?url=${encodeURIComponent(clean)}`;
}

export function shouldPreferImageProxy() {
  try {
    if (typeof window !== 'undefined' && window.__auPreferPfpProxy === true) return true;
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem('au_supabase_proxy_pref_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.proxy === true && Date.now() - Number(parsed.ts || 0) < 6 * 60 * 60 * 1000) {
          return true;
        }
      }
    }
  } catch (_) {}
  return false;
}

function getSupabaseProxyUrls() {
  const endpoints = [];
  try {
    if (typeof window !== 'undefined' && window.location) {
      const proto = String(window.location.protocol || '');
      const origin = String(window.location.origin || '');
      if (origin && origin !== 'null' && (proto === 'http:' || proto === 'https:')) {
        endpoints.push(`${origin}/api/supabase`);
      }
    }
  } catch (_) {}
  const prod = 'https://animeuniverse.pages.dev/api/supabase';
  if (!endpoints.includes(prod)) endpoints.push(prod);
  return endpoints;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

async function detectImageMagicFormat(file) {
  try {
    const buf = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (buf.byteLength < 12) return null;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return 'image/png';
    }
    // WebP: RIFF....WEBP
    if (
      buf[0] === 0x52 &&
      buf[1] === 0x49 &&
      buf[2] === 0x46 &&
      buf[3] === 0x46 &&
      buf[8] === 0x57 &&
      buf[9] === 0x45 &&
      buf[10] === 0x42 &&
      buf[11] === 0x50
    ) {
      return 'image/webp';
    }
    return null;
  } catch (_) {
    return null;
  }
}

export async function validatePfpFile(file) {
  if (!file) {
    return { ok: false, error: 'Please choose an image file.' };
  }
  if (!file.size || file.size <= 0) {
    return { ok: false, error: 'The selected file is empty.' };
  }
  if (file.size > PFP_MAX_ORIGINAL_BYTES) {
    return {
      ok: false,
      error: `Image is too large (${formatBytes(file.size)}). Maximum allowed size is 5 MB.`
    };
  }
  const mime = String(file.type || '').toLowerCase();
  const hasAllowedMime = ALLOWED_MIME_TYPES.has(mime);
  const hasAllowedExt = ALLOWED_EXTENSIONS.test(String(file.name || ''));
  if (!hasAllowedMime && !hasAllowedExt) {
    return {
      ok: false,
      error: 'Unsupported file format. Please choose a JPG, JPEG, PNG, or WebP image.'
    };
  }
  const magicFormat = await detectImageMagicFormat(file);
  if (!magicFormat) {
    return {
      ok: false,
      error: 'The file could not be verified as a valid JPG, PNG, or WebP image.'
    };
  }
  return { ok: true, format: magicFormat };
}

async function decodeImageWithOrientation(file) {
  // Prefer createImageBitmap with EXIF orientation support
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        dispose: () => {
          try { bitmap.close(); } catch (_) {}
        }
      };
    } catch (_) {
      // Fallback below for older WebViews
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image.'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      dispose: () => {
        try { URL.revokeObjectURL(objectUrl); } catch (_) {}
      }
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function getRotatedBounds(imgW, imgH, rotationDeg) {
  const norm = ((rotationDeg % 360) + 360) % 360;
  if (norm === 90 || norm === 270) {
    return { width: imgH, height: imgW };
  }
  return { width: imgW, height: imgH };
}

function computeBaseCoverScale(rotW, rotH, viewportSize) {
  return Math.max(viewportSize / Math.max(1, rotW), viewportSize / Math.max(1, rotH));
}

function clampOffsets(offsetX, offsetY, rotW, rotH, totalScale, viewportSize) {
  const maxX = Math.max(0, (rotW * totalScale - viewportSize) / 2);
  const maxY = Math.max(0, (rotH * totalScale - viewportSize) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, offsetX)),
    y: Math.max(-maxY, Math.min(maxY, offsetY))
  };
}

function drawTransformedImage(ctx, decoded, viewportSize, { zoom, rotationDeg, offsetX, offsetY }) {
  const { width: rotW, height: rotH } = getRotatedBounds(decoded.width, decoded.height, rotationDeg);
  const baseScale = computeBaseCoverScale(rotW, rotH, viewportSize);
  const totalScale = baseScale * zoom;
  const clamped = clampOffsets(offsetX, offsetY, rotW, rotH, totalScale, viewportSize);

  ctx.save();
  ctx.clearRect(0, 0, viewportSize, viewportSize);
  ctx.fillStyle = '#0B0D14';
  ctx.fillRect(0, 0, viewportSize, viewportSize);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.translate(viewportSize / 2 + clamped.x, viewportSize / 2 + clamped.y);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.scale(totalScale, totalScale);
  ctx.drawImage(decoded.source, -decoded.width / 2, -decoded.height / 2, decoded.width, decoded.height);
  ctx.restore();

  return clamped;
}

function canvasToBlobPromise(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob) reject(new Error('Failed to encode image.'));
          else resolve(blob);
        },
        type,
        quality
      );
    } catch (err) {
      reject(err);
    }
  });
}

async function renderOptimizedWebP(decoded, editorViewportSize, transform) {
  const canvas = document.createElement('canvas');
  canvas.width = PFP_OUTPUT_SIZE;
  canvas.height = PFP_OUTPUT_SIZE;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Image processing is not supported on this device.');
  }

  const ratio = PFP_OUTPUT_SIZE / Math.max(1, editorViewportSize);
  drawTransformedImage(ctx, decoded, PFP_OUTPUT_SIZE, {
    zoom: transform.zoom,
    rotationDeg: transform.rotationDeg,
    offsetX: transform.offsetX * ratio,
    offsetY: transform.offsetY * ratio
  });

  // Adaptive quality compression targeting ~50-150 KB while preserving crispness
  const qualities = [0.86, 0.78, 0.70, 0.62, 0.54, 0.46, 0.38, 0.30];
  let bestBlob = null;

  for (const q of qualities) {
    const blob = await canvasToBlobPromise(canvas, 'image/webp', q);
    if (!blob || blob.type !== 'image/webp') {
      throw new Error('Your browser does not support WebP compression. Please try Chrome, Edge, Firefox, or Safari 16+.');
    }
    bestBlob = blob;
    if (blob.size <= PFP_TARGET_MAX_BYTES) {
      break;
    }
  }

  if (!bestBlob || bestBlob.size <= 0) {
    throw new Error('Image compression failed. Please try a different image.');
  }
  if (bestBlob.size > PFP_HARD_UPLOAD_MAX_BYTES) {
    throw new Error(
      `Compressed image is still too large (${formatBytes(bestBlob.size)}). Please try a simpler or smaller image.`
    );
  }
  return bestBlob;
}

export function createPfpManager(bridge) {
  // In-memory cache scoped per userId to avoid redundant DB queries
  let cache = {
    userId: null,
    history: [],
    current: null,
    loadedAt: 0,
    loading: false,
    error: ''
  };

  let editorCleanup = null;
  let activeBusy = false;
  let edgeFnUnavailable = false;
  let activeEpoch = 0;

  const esc = (s) =>
    typeof bridge.escapeHtml === 'function'
      ? bridge.escapeHtml(String(s ?? ''))
      : String(s ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');

  function getSession() {
    return bridge.getSession?.() || null;
  }

  function isRequestStillCurrent(expectedUid, expectedEpoch) {
    return Boolean(expectedUid && activeEpoch === expectedEpoch && getSession()?.userId === expectedUid);
  }

  function ensureUserCacheFresh() {
    const uid = getSession()?.userId || null;
    if (cache.userId !== uid) {
      activeEpoch += 1;
      activeBusy = false;
      closeEditor();
      cache = {
        userId: uid,
        history: [],
        current: null,
        loadedAt: 0,
        loading: false,
        error: ''
      };
    }
  }

  function getState() {
    ensureUserCacheFresh();
    return {
      history: cache.history,
      current: cache.current,
      loading: cache.loading,
      busy: activeBusy,
      error: cache.error,
      maxSaved: PFP_MAX_SAVED
    };
  }

  function buildPublicPfpUrl(baseUrl, storagePath) {
    return `${baseUrl}/storage/v1/object/public/${PFP_BUCKET}/${storagePath}`;
  }

  function decoratePfpRows(baseUrl, rows) {
    return (Array.isArray(rows) ? rows : []).map((r) => ({
      id: r.id,
      user_id: r.user_id,
      storage_path: r.storage_path,
      public_url: buildPublicPfpUrl(baseUrl, r.storage_path),
      is_current: Boolean(r.is_current),
      created_at: r.created_at
    }));
  }

  function isNetworkOrMissingFnError(err, status = 0) {
    if (status === 404) return true;
    const msg = String(err?.message || err || '').toLowerCase();
    return (
      err?.name === 'TypeError' ||
      err?.name === 'AbortError' ||
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('load failed') ||
      msg.includes('fetch failed') ||
      msg.includes('aborted')
    );
  }

  function normalizePfpErrorMessage(err) {
    const raw = String(err?.message || err || '').trim();
    const lower = raw.toLowerCase();
    if (!raw || lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
      return 'Could not reach the server. Check your connection and try again.';
    }
    if (lower.includes('42p01') || lower.includes('pgrst205') || (lower.includes('user_pfps') && lower.includes('not found'))) {
      return 'Custom profile pictures are not set up on this server yet.';
    }
    return raw;
  }

  async function proxySupabaseFetch(payload, timeoutMs = 15000) {
    const endpoints = getSupabaseProxyUrls();
    let lastErr = null;
    for (const ep of endpoints) {
      try {
        const resp = await fetchWithTimeout(
          ep,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          },
          timeoutMs
        );
        if (resp.status === 404 || resp.status === 405) {
          const cloneText = await resp.clone().text().catch(() => '');
          if (!cloneText.includes('"PGRST') && !cloneText.includes('"NOT_FOUND"')) {
            continue;
          }
        }
        return resp;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Could not reach the server.');
  }

  async function restJson(baseUrl, apiKey, token, path, options = {}, allowRetry = true) {
    const method = options.method || 'GET';
    const prefer = options.headers?.Prefer || options.headers?.prefer || '';
    const parseResp = async (resp) => {
      if (resp.status === 401 && allowRetry && typeof bridge.refreshSessionTokenIfNeeded === 'function') {
        const refreshed = await bridge.refreshSessionTokenIfNeeded(true).catch(() => false);
        const nextToken = getSession()?.accessToken;
        if (refreshed && nextToken) {
          return await restJson(baseUrl, apiKey, nextToken, path, options, false);
        }
      }
      const text = resp.status === 204 || resp.status === 205 || resp.status === 304 ? '' : await resp.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch (_) { data = null; }
      }
      if (!resp.ok) {
        const msg = data?.message || data?.error || data?.hint || `Request failed (${resp.status}).`;
        const err = new Error(msg);
        err.status = resp.status;
        err.code = data?.code || '';
        throw err;
      }
      return data;
    };

    if (typeof bridge.fetchViaSupabaseTransport === 'function') {
      const resp = await bridge.fetchViaSupabaseTransport(path, method, options.body, token, prefer);
      return await parseResp(resp);
    }

    const headers = {
      apikey: apiKey,
      Authorization: `Bearer ${token}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    };
    try {
      const resp = await fetchWithTimeout(
        `${baseUrl}${path}`,
        {
          method,
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined
        },
        6000
      );
      return await parseResp(resp);
    } catch (netErr) {
      if (!isNetworkOrMissingFnError(netErr)) throw netErr;
      const proxyResp = await proxySupabaseFetch({
        path,
        method,
        accessToken: token,
        prefer,
        body: options.body !== undefined ? options.body : undefined
      });
      return await parseResp(proxyResp);
    }
  }

  async function fetchOwnPfpsRest(baseUrl, apiKey, token, uid) {
    const q = `/rest/v1/user_pfps?select=id,user_id,storage_path,is_current,created_at&user_id=eq.${encodeURIComponent(uid)}&order=is_current.desc,created_at.desc`;
    const rows = await restJson(baseUrl, apiKey, token, q);
    return Array.isArray(rows) ? rows.filter((r) => r && r.user_id === uid) : [];
  }

  async function removeStorageObjectRest(baseUrl, apiKey, token, storagePath) {
    const objPath = `/storage/v1/object/${PFP_BUCKET}/${storagePath}`;
    let resp;
    try {
      resp = await fetchWithTimeout(
        `${baseUrl}${objPath}`,
        {
          method: 'DELETE',
          headers: { apikey: apiKey, Authorization: `Bearer ${token}` }
        },
        6000
      );
    } catch (netErr) {
      if (!isNetworkOrMissingFnError(netErr)) throw netErr;
      resp = await proxySupabaseFetch({
        path: objPath,
        method: 'DELETE',
        accessToken: token
      });
    }
    if (!resp.ok && resp.status !== 404 && resp.status !== 400) {
      const errBody = await resp.json().catch(() => ({}));
      const msg = String(errBody?.message || errBody?.error || '').toLowerCase();
      if (!msg.includes('not found') && !msg.includes('no such')) {
        throw new Error(errBody?.message || errBody?.error || `Storage delete failed (${resp.status}).`);
      }
    }
  }

  async function callManagePfpViaRest(payload, baseUrl, apiKey, token, uid) {
    const action = String(payload?.action || '').trim().toLowerCase();

    if (action === 'list') {
      const rows = await fetchOwnPfpsRest(baseUrl, apiKey, token, uid);
      const history = decoratePfpRows(baseUrl, rows);
      const current = history.find((r) => r.is_current) || null;
      return { current, history, max_saved: PFP_MAX_SAVED };
    }

    if (action === 'commit') {
      const storagePath = String(payload?.storage_path || '').trim();
      if (!storagePath || !storagePath.startsWith(`${uid}/pfp_`)) {
        throw new Error('Invalid storage path for this account.');
      }

      const existing = await fetchOwnPfpsRest(baseUrl, apiKey, token, uid);
      const prevCurrent = existing.find((r) => r.is_current) || null;

      // Free room BEFORE inserting so the DB owner-insert limit trigger (max 3) passes cleanly
      if (existing.length >= PFP_MAX_SAVED) {
        const sortedOldestFirst = [...existing]
          .filter((r) => r.storage_path !== storagePath)
          .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
        const toRemoveCount = existing.length - PFP_MAX_SAVED + 1;
        const candidates = sortedOldestFirst.slice(0, toRemoveCount);
        for (const old of candidates) {
          try { await removeStorageObjectRest(baseUrl, apiKey, token, old.storage_path); } catch (_) {}
          await restJson(
            baseUrl, apiKey, token,
            `/rest/v1/user_pfps?id=eq.${encodeURIComponent(old.id)}&user_id=eq.${encodeURIComponent(uid)}`,
            { method: 'DELETE' }
          );
        }
      }

      await restJson(
        baseUrl, apiKey, token,
        `/rest/v1/user_pfps?user_id=eq.${encodeURIComponent(uid)}&is_current=eq.true`,
        { method: 'PATCH', body: { is_current: false } }
      );

      try {
        await restJson(
          baseUrl, apiKey, token,
          `/rest/v1/user_pfps`,
          {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: { user_id: uid, storage_path: storagePath, is_current: true }
          }
        );
      } catch (insErr) {
        if (prevCurrent?.id) {
          try {
            await restJson(
              baseUrl, apiKey, token,
              `/rest/v1/user_pfps?id=eq.${encodeURIComponent(prevCurrent.id)}&user_id=eq.${encodeURIComponent(uid)}`,
              { method: 'PATCH', body: { is_current: true } }
            );
          } catch (_) {}
        }
        throw insErr;
      }

      const newPublicUrl = buildPublicPfpUrl(baseUrl, storagePath);
      const patchedProfile = await restJson(
        baseUrl, apiKey, token,
        `/rest/v1/profiles?id=eq.${encodeURIComponent(uid)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: { avatar_url: newPublicUrl, updated_at: new Date().toISOString() }
        }
      );
      if (Array.isArray(patchedProfile) && patchedProfile.length === 0) {
        throw new Error('Could not update your profile avatar record. Please sign out and back in.');
      }

      const updatedRows = await fetchOwnPfpsRest(baseUrl, apiKey, token, uid);
      const history = decoratePfpRows(baseUrl, updatedRows);
      const current = history.find((r) => r.is_current) || null;
      return { current, history, profile_avatar_url: newPublicUrl };
    }

    if (action === 'restore') {
      const pfpId = String(payload?.pfp_id || '').trim();
      const rows = await fetchOwnPfpsRest(baseUrl, apiKey, token, uid);
      const target = rows.find((r) => r.id === pfpId);
      if (!target) throw new Error('Profile picture not found.');
      const prevCurrent = rows.find((r) => r.is_current) || null;

      await restJson(
        baseUrl, apiKey, token,
        `/rest/v1/user_pfps?user_id=eq.${encodeURIComponent(uid)}&is_current=eq.true`,
        { method: 'PATCH', body: { is_current: false } }
      );
      try {
        await restJson(
          baseUrl, apiKey, token,
          `/rest/v1/user_pfps?id=eq.${encodeURIComponent(pfpId)}&user_id=eq.${encodeURIComponent(uid)}`,
          { method: 'PATCH', body: { is_current: true } }
        );
      } catch (promErr) {
        if (prevCurrent?.id) {
          try {
            await restJson(
              baseUrl, apiKey, token,
              `/rest/v1/user_pfps?id=eq.${encodeURIComponent(prevCurrent.id)}&user_id=eq.${encodeURIComponent(uid)}`,
              { method: 'PATCH', body: { is_current: true } }
            );
          } catch (_) {}
        }
        throw promErr;
      }

      const restoredUrl = buildPublicPfpUrl(baseUrl, target.storage_path);
      const restoredProfile = await restJson(
        baseUrl, apiKey, token,
        `/rest/v1/profiles?id=eq.${encodeURIComponent(uid)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: { avatar_url: restoredUrl, updated_at: new Date().toISOString() }
        }
      );
      if (Array.isArray(restoredProfile) && restoredProfile.length === 0) {
        throw new Error('Could not update your profile avatar record. Please sign out and back in.');
      }

      const updatedRows = await fetchOwnPfpsRest(baseUrl, apiKey, token, uid);
      const history = decoratePfpRows(baseUrl, updatedRows);
      const current = history.find((r) => r.is_current) || null;
      return { current, history, profile_avatar_url: restoredUrl };
    }

    if (action === 'delete') {
      const pfpId = String(payload?.pfp_id || '').trim();
      const rows = await fetchOwnPfpsRest(baseUrl, apiKey, token, uid);
      const target = rows.find((r) => r.id === pfpId);
      if (!target) throw new Error('Profile picture not found.');

      await removeStorageObjectRest(baseUrl, apiKey, token, target.storage_path);
      await restJson(
        baseUrl, apiKey, token,
        `/rest/v1/user_pfps?id=eq.${encodeURIComponent(pfpId)}&user_id=eq.${encodeURIComponent(uid)}`,
        { method: 'DELETE' }
      );

      const remaining = await fetchOwnPfpsRest(baseUrl, apiKey, token, uid);
      let nextProfileAvatarUrl = null;
      if (target.is_current) {
        if (remaining.length > 0) {
          const fallbackRow = remaining[0];
          await restJson(
            baseUrl, apiKey, token,
            `/rest/v1/user_pfps?id=eq.${encodeURIComponent(fallbackRow.id)}&user_id=eq.${encodeURIComponent(uid)}`,
            { method: 'PATCH', body: { is_current: true } }
          );
          nextProfileAvatarUrl = buildPublicPfpUrl(baseUrl, fallbackRow.storage_path);
        }
        await restJson(
          baseUrl, apiKey, token,
          `/rest/v1/profiles?id=eq.${encodeURIComponent(uid)}`,
          { method: 'PATCH', body: { avatar_url: nextProfileAvatarUrl, updated_at: new Date().toISOString() } }
        );
      } else {
        const curr = remaining.find((r) => r.is_current) || null;
        nextProfileAvatarUrl = curr ? buildPublicPfpUrl(baseUrl, curr.storage_path) : null;
      }

      const updatedRows = await fetchOwnPfpsRest(baseUrl, apiKey, token, uid);
      const history = decoratePfpRows(baseUrl, updatedRows);
      const current = history.find((r) => r.is_current) || null;
      return { deleted: true, deleted_id: pfpId, current, history, profile_avatar_url: nextProfileAvatarUrl };
    }

    throw new Error('Unsupported profile picture action.');
  }

  async function callManagePfp(payload) {
    const session = getSession();
    if (!session?.accessToken || !session?.userId) {
      throw new Error('Please sign in to manage custom profile pictures.');
    }
    if (typeof bridge.refreshSessionTokenIfNeeded === 'function') {
      await bridge.refreshSessionTokenIfNeeded(false);
    }
    const freshSession = getSession();
    const token = freshSession?.accessToken;
    const uid = freshSession?.userId;
    if (!token || !uid) throw new Error('Your session has expired. Please sign in again.');

    const baseUrl = String(bridge.getVaultBaseUrl?.() || '').replace(/\/+$/, '');
    const apiKey = bridge.getVaultPublicKey?.() || '';
    if (!baseUrl) throw new Error('Cloud configuration is missing.');

    // Try the manage-pfp Edge Function (direct or proxied) first; gracefully fall back to owner-RLS REST/Storage
    if (!edgeFnUnavailable) {
      try {
        const resp =
          typeof bridge.fetchViaSupabaseTransport === 'function'
            ? await bridge.fetchViaSupabaseTransport('/functions/v1/manage-pfp', 'POST', payload, token)
            : await fetchWithTimeout(
                `${baseUrl}/functions/v1/manage-pfp`,
                {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    apikey: apiKey,
                    Authorization: `Bearer ${token}`
                  },
                  body: JSON.stringify(payload)
                },
                9000
              );

        const data = await resp.json().catch(() => ({}));
        if (resp.ok) return data;
        if (resp.status === 401 && typeof bridge.refreshSessionTokenIfNeeded === 'function') {
          const refreshed = await bridge.refreshSessionTokenIfNeeded(true).catch(() => false);
          const nextToken = getSession()?.accessToken;
          if (refreshed && nextToken) {
            return await callManagePfpRestOrEdge(payload, baseUrl, apiKey, nextToken, uid);
          }
        }
        if (resp.status !== 404) {
          throw new Error(data?.error || `Profile picture request failed (${resp.status}).`);
        }
        edgeFnUnavailable = true;
      } catch (err) {
        if (!isNetworkOrMissingFnError(err)) {
          throw err;
        }
        // Retry manage-pfp once via /api/supabase proxy if direct failed
        try {
          const pResp = await proxySupabaseFetch({
            path: '/functions/v1/manage-pfp',
            method: 'POST',
            accessToken: token,
            body: payload
          }, 12000);
          const pData = await pResp.json().catch(() => ({}));
          if (pResp.ok) return pData;
          if (pResp.status === 404) {
            edgeFnUnavailable = true;
          } else {
            throw new Error(pData?.error || `Profile picture request failed (${pResp.status}).`);
          }
        } catch (proxyErr) {
          if (!isNetworkOrMissingFnError(proxyErr)) {
            throw proxyErr;
          }
          // Do not permanently disable Edge Function on a transient network glitch
        }
      }
    }

    try {
      return await callManagePfpViaRest(payload, baseUrl, apiKey, getSession()?.accessToken || token, uid);
    } catch (restErr) {
      throw new Error(normalizePfpErrorMessage(restErr));
    }
  }

  async function callManagePfpRestOrEdge(payload, baseUrl, apiKey, token, uid) {
    try {
      return await callManagePfpViaRest(payload, baseUrl, apiKey, token, uid);
    } catch (restErr) {
      throw new Error(normalizePfpErrorMessage(restErr));
    }
  }

  async function uploadWebpToStorage(storagePath, blob, allowRetry = true) {
    if (typeof bridge.refreshSessionTokenIfNeeded === 'function') {
      await bridge.refreshSessionTokenIfNeeded(false);
    }
    const session = getSession();
    const token = session?.accessToken;
    if (!token) throw new Error('Please sign in to upload a profile picture.');

    const baseUrl = String(bridge.getVaultBaseUrl?.() || '').replace(/\/+$/, '');
    const apiKey = bridge.getVaultPublicKey?.() || '';
    const objPath = `/storage/v1/object/${PFP_BUCKET}/${storagePath}`;
    const uploadUrl = `${baseUrl}${objPath}`;

    let resp;
    try {
      resp = await fetchWithTimeout(
        uploadUrl,
        {
          method: 'POST',
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'image/webp',
            'x-upsert': 'false',
            'cache-control': '31536000'
          },
          body: blob
        },
        9000
      );
    } catch (netErr) {
      if (!isNetworkOrMissingFnError(netErr)) throw netErr;
      const arrBuf = await blob.arrayBuffer();
      resp = await proxySupabaseFetch({
        path: objPath,
        method: 'POST',
        accessToken: token,
        contentType: 'image/webp',
        upsert: 'false',
        cacheControl: '31536000',
        bodyBase64: arrayBufferToBase64(arrBuf)
      }, 20000);
    }

    if (resp.status === 401 && allowRetry && typeof bridge.refreshSessionTokenIfNeeded === 'function') {
      const refreshed = await bridge.refreshSessionTokenIfNeeded(true).catch(() => false);
      if (refreshed) {
        return await uploadWebpToStorage(storagePath, blob, false);
      }
    }

    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      const msg = errBody?.message || errBody?.error || `Upload failed (${resp.status}).`;
      throw new Error(msg);
    }
  }

  async function tryCleanupOrphanStorageObject(storagePath) {
    try {
      const session = getSession();
      const token = session?.accessToken;
      if (!token) return;
      const baseUrl = String(bridge.getVaultBaseUrl?.() || '').replace(/\/+$/, '');
      const apiKey = bridge.getVaultPublicKey?.() || '';
      const objPath = `/storage/v1/object/${PFP_BUCKET}/${storagePath}`;
      try {
        await fetchWithTimeout(
          `${baseUrl}${objPath}`,
          {
            method: 'DELETE',
            headers: {
              apikey: apiKey,
              Authorization: `Bearer ${token}`
            }
          },
          5000
        );
      } catch (_) {
        await proxySupabaseFetch({
          path: objPath,
          method: 'DELETE',
          accessToken: token
        }, 8000);
      }
    } catch (_) {}
  }

  function applyServerResult(data, shouldNotifyProfile = false, expectedUid = null, expectedEpoch = null) {
    const currentUid = getSession()?.userId || null;
    if (expectedUid !== null && currentUid !== expectedUid) return false;
    if (expectedEpoch !== null && activeEpoch !== expectedEpoch) return false;
    const rawHistory = Array.isArray(data?.history) ? data.history : [];
    const history = currentUid ? rawHistory.filter((r) => !r?.user_id || r.user_id === currentUid) : rawHistory;
    const current = data?.current || history.find((r) => r.is_current) || null;
    cache = {
      userId: currentUid,
      history,
      current,
      loadedAt: Date.now(),
      loading: false,
      error: ''
    };
    if (shouldNotifyProfile) {
      const nextUrl =
        data?.profile_avatar_url !== undefined
          ? data.profile_avatar_url || null
          : current?.public_url || null;
      bridge.onAvatarUrlChanged?.(nextUrl, { history, current });
    }
    bridge.onStateChange?.();
    return true;
  }

  async function loadHistory({ force = false } = {}) {
    ensureUserCacheFresh();
    const uid = getSession()?.userId;
    if (!uid) return [];
    const epoch = activeEpoch;
    if (!force && cache.loadedAt > 0 && Date.now() - cache.loadedAt < CACHE_TTL_MS) {
      return cache.history;
    }
    if (cache.loading) return cache.history;

    cache.loading = true;
    cache.error = '';
    bridge.onStateChange?.();
    try {
      const data = await callManagePfp({ action: 'list' });
      if (!isRequestStillCurrent(uid, epoch)) return [];
      applyServerResult(data, false, uid, epoch);
      return cache.history;
    } catch (err) {
      if (!isRequestStillCurrent(uid, epoch)) return [];
      cache.loading = false;
      cache.error = normalizePfpErrorMessage(err);
      bridge.onStateChange?.();
      return cache.history;
    }
  }

  async function restorePfp(pfpId) {
    if (!pfpId || activeBusy) return;
    ensureUserCacheFresh();
    const uid = getSession()?.userId;
    if (!uid) return;
    const epoch = activeEpoch;
    activeBusy = true;
    cache.error = '';
    bridge.onStateChange?.();
    try {
      const data = await callManagePfp({ action: 'restore', pfp_id: pfpId });
      if (!isRequestStillCurrent(uid, epoch)) return;
      applyServerResult(data, true, uid, epoch);
      bridge.showToast?.('Profile picture restored!');
    } catch (err) {
      if (!isRequestStillCurrent(uid, epoch)) return;
      cache.error = String(err?.message || 'Could not restore profile picture.');
      bridge.showToast?.(cache.error, true);
    } finally {
      if (isRequestStillCurrent(uid, epoch)) {
        activeBusy = false;
        bridge.onStateChange?.();
      }
    }
  }

  async function deletePfp(pfpId) {
    if (!pfpId || activeBusy) return;
    ensureUserCacheFresh();
    const uid = getSession()?.userId;
    if (!uid) return;
    const epoch = activeEpoch;
    const item = cache.history.find((r) => r.id === pfpId);
    const label = item?.is_current
      ? 'Delete your current profile picture? Your avatar will fall back to your previous saved picture or royal portrait.'
      : 'Delete this saved profile picture permanently?';
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(label)) {
      return;
    }

    activeBusy = true;
    cache.error = '';
    bridge.onStateChange?.();
    try {
      const data = await callManagePfp({ action: 'delete', pfp_id: pfpId });
      if (!isRequestStillCurrent(uid, epoch)) return;
      applyServerResult(data, true, uid, epoch);
      bridge.showToast?.(
        item?.is_current ? 'Current picture removed.' : 'Saved profile picture deleted.'
      );
    } catch (err) {
      if (!isRequestStillCurrent(uid, epoch)) return;
      cache.error = String(err?.message || 'Could not delete profile picture.');
      bridge.showToast?.(cache.error, true);
    } finally {
      if (isRequestStillCurrent(uid, epoch)) {
        activeBusy = false;
        bridge.onStateChange?.();
      }
    }
  }

  function closeEditor() {
    if (typeof editorCleanup === 'function') {
      editorCleanup();
      editorCleanup = null;
    }
  }

  async function openEditorForFile(file) {
    const session = getSession();
    if (!session?.userId) {
      bridge.showToast?.('Please sign in to upload a custom profile picture.', true);
      return;
    }

    const validation = await validatePfpFile(file);
    if (!validation.ok) {
      bridge.showToast?.(validation.error, true);
      return;
    }

    let decoded;
    try {
      decoded = await decodeImageWithOrientation(file);
    } catch (err) {
      bridge.showToast?.(String(err?.message || 'Could not read the selected image.'), true);
      return;
    }

    if (!decoded.width || !decoded.height) {
      decoded.dispose();
      bridge.showToast?.('Invalid image dimensions.', true);
      return;
    }

    closeEditor();

    const VIEWPORT_PX = 300;
    const editorState = {
      zoom: 1,
      rotationDeg: 0,
      offsetX: 0,
      offsetY: 0,
      saving: false,
      error: ''
    };

    const overlay = document.createElement('div');
    overlay.className = 'pfp-editor-backdrop';
    overlay.id = 'pfp-editor-backdrop';
    overlay.innerHTML = `
      <div class="pfp-editor-sheet" role="dialog" aria-modal="true" aria-labelledby="pfp-editor-title">
        <div class="pfp-editor-header">
          <div>
            <div class="pfp-editor-kicker">ADJUST PORTRAIT</div>
            <h3 class="serif-heading pfp-editor-title" id="pfp-editor-title">Edit Profile Picture</h3>
          </div>
          <button type="button" class="pfp-editor-close" id="pfp-editor-close" aria-label="Cancel">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        <div class="pfp-editor-stage-wrap">
          <div class="pfp-editor-stage" id="pfp-editor-stage">
            <canvas id="pfp-editor-canvas" width="${VIEWPORT_PX}" height="${VIEWPORT_PX}"></canvas>
            <div class="pfp-editor-grid" aria-hidden="true"></div>
            <div class="pfp-editor-circle-mask" aria-hidden="true"></div>
          </div>
          <div class="pfp-editor-pill-meta">
            <span class="tabular-num">${decoded.width}×${decoded.height}</span>
            <span class="pfp-meta-dot" aria-hidden="true"></span>
            <span class="tabular-num">${esc(formatBytes(file.size))}</span>
          </div>
        </div>

        <div class="pfp-editor-controls">
          <div class="pfp-editor-zoom-row">
            <button type="button" class="pfp-icon-btn" id="pfp-zoom-out" aria-label="Zoom out">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
            <input type="range" id="pfp-zoom-slider" min="1" max="3" step="0.01" value="1" aria-label="Zoom" />
            <button type="button" class="pfp-icon-btn" id="pfp-zoom-in" aria-label="Zoom in">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
            <span class="pfp-editor-zoom-val tabular-num" id="pfp-zoom-val">1.0×</span>
          </div>
          <div class="pfp-editor-toolbar" role="group" aria-label="Image adjustments">
            <button type="button" class="pfp-tool-btn" id="pfp-rotate-left" title="Rotate left" aria-label="Rotate left">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
              <span>Left</span>
            </button>
            <button type="button" class="pfp-tool-btn" id="pfp-rotate-right" title="Rotate right" aria-label="Rotate right">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              <span>Right</span>
            </button>
            <button type="button" class="pfp-tool-btn" id="pfp-reset" title="Reset crop" aria-label="Reset crop">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div class="pfp-editor-error" id="pfp-editor-error" style="display:none;"></div>

        <div class="pfp-editor-actions">
          <button type="button" class="pfp-act-btn is-cancel" id="pfp-editor-cancel">Cancel</button>
          <button type="button" class="pfp-act-btn is-save" id="pfp-editor-confirm">Save Picture</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const canvas = overlay.querySelector('#pfp-editor-canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    const zoomSlider = overlay.querySelector('#pfp-zoom-slider');
    const zoomVal = overlay.querySelector('#pfp-zoom-val');
    const errEl = overlay.querySelector('#pfp-editor-error');
    const confirmBtn = overlay.querySelector('#pfp-editor-confirm');
    const cancelBtn = overlay.querySelector('#pfp-editor-cancel');
    const closeBtn = overlay.querySelector('#pfp-editor-close');
    const stage = overlay.querySelector('#pfp-editor-stage');

    const renderFrame = () => {
      const clamped = drawTransformedImage(ctx, decoded, VIEWPORT_PX, editorState);
      editorState.offsetX = clamped.x;
      editorState.offsetY = clamped.y;

      const pct = Math.max(0, Math.min(100, ((editorState.zoom - 1) / 2) * 100));
      if (zoomSlider) {
        zoomSlider.style.setProperty('--zoom-pct', `${pct.toFixed(1)}%`);
        if (Math.abs(Number(zoomSlider.value) - editorState.zoom) > 0.005) {
          zoomSlider.value = String(editorState.zoom);
        }
      }
      if (zoomVal) zoomVal.textContent = `${editorState.zoom.toFixed(1)}×`;
    };

    const setError = (msg) => {
      editorState.error = String(msg || '');
      if (errEl) {
        errEl.textContent = editorState.error;
        errEl.style.display = editorState.error ? 'block' : 'none';
      }
    };

    const setSaving = (saving, label = 'Save Picture') => {
      editorState.saving = saving;
      activeBusy = saving;
      confirmBtn.disabled = saving;
      cancelBtn.disabled = saving;
      closeBtn.disabled = saving;
      confirmBtn.textContent = label;
    };

    // Pointer drag & two-finger pinch zoom
    const pointers = new Map();
    let lastPinchDist = null;
    let lastPanCenter = null;

    const getPointerMetrics = () => {
      const pts = Array.from(pointers.values());
      if (pts.length === 1) {
        return { cx: pts[0].x, cy: pts[0].y, dist: 0 };
      }
      if (pts.length >= 2) {
        const dx = pts[1].x - pts[0].x;
        const dy = pts[1].y - pts[0].y;
        return {
          cx: (pts[0].x + pts[1].x) / 2,
          cy: (pts[0].y + pts[1].y) / 2,
          dist: Math.hypot(dx, dy)
        };
      }
      return null;
    };

    const onPointerDown = (ev) => {
      if (editorState.saving) return;
      stage.setPointerCapture?.(ev.pointerId);
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const m = getPointerMetrics();
      if (m) {
        lastPanCenter = { x: m.cx, y: m.cy };
        lastPinchDist = m.dist || null;
      }
      stage.classList.add('is-dragging');
    };

    const onPointerMove = (ev) => {
      if (!pointers.has(ev.pointerId) || editorState.saving) return;
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const m = getPointerMetrics();
      if (!m) return;
      if (lastPanCenter) {
        const dragScale = VIEWPORT_PX / Math.max(1, stage.clientWidth || VIEWPORT_PX);
        editorState.offsetX += (m.cx - lastPanCenter.x) * dragScale;
        editorState.offsetY += (m.cy - lastPanCenter.y) * dragScale;
      }
      if (m.dist > 0 && lastPinchDist && lastPinchDist > 0) {
        const scaleFactor = m.dist / lastPinchDist;
        editorState.zoom = Math.max(1, Math.min(3, editorState.zoom * scaleFactor));
      }
      lastPanCenter = { x: m.cx, y: m.cy };
      lastPinchDist = m.dist || null;
      renderFrame();
    };

    const onPointerUp = (ev) => {
      pointers.delete(ev.pointerId);
      const m = getPointerMetrics();
      if (m) {
        lastPanCenter = { x: m.cx, y: m.cy };
        lastPinchDist = m.dist || null;
      } else {
        lastPanCenter = null;
        lastPinchDist = null;
        stage.classList.remove('is-dragging');
      }
    };

    const onWheel = (ev) => {
      if (editorState.saving) return;
      ev.preventDefault();
      const delta = -ev.deltaY * 0.0015;
      editorState.zoom = Math.max(1, Math.min(3, editorState.zoom + delta));
      renderFrame();
    };

    const onKeyDown = (ev) => {
      if (ev.key === 'Escape' && !editorState.saving) {
        closeEditor();
      }
    };

    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove);
    stage.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointercancel', onPointerUp);
    stage.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);

    zoomSlider.addEventListener('input', () => {
      editorState.zoom = Math.max(1, Math.min(3, Number(zoomSlider.value) || 1));
      renderFrame();
    });
    overlay.querySelector('#pfp-zoom-out').addEventListener('click', () => {
      editorState.zoom = Math.max(1, Number((editorState.zoom - 0.15).toFixed(2)));
      renderFrame();
    });
    overlay.querySelector('#pfp-zoom-in').addEventListener('click', () => {
      editorState.zoom = Math.min(3, Number((editorState.zoom + 0.15).toFixed(2)));
      renderFrame();
    });
    overlay.querySelector('#pfp-rotate-left').addEventListener('click', () => {
      editorState.rotationDeg = (editorState.rotationDeg - 90 + 360) % 360;
      editorState.offsetX = 0;
      editorState.offsetY = 0;
      renderFrame();
    });
    overlay.querySelector('#pfp-rotate-right').addEventListener('click', () => {
      editorState.rotationDeg = (editorState.rotationDeg + 90) % 360;
      editorState.offsetX = 0;
      editorState.offsetY = 0;
      renderFrame();
    });
    overlay.querySelector('#pfp-reset').addEventListener('click', () => {
      editorState.zoom = 1;
      editorState.rotationDeg = 0;
      editorState.offsetX = 0;
      editorState.offsetY = 0;
      renderFrame();
    });

    const handleCancel = () => {
      if (!editorState.saving) closeEditor();
    };
    cancelBtn.addEventListener('click', handleCancel);
    closeBtn.addEventListener('click', handleCancel);
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) handleCancel();
    });

    confirmBtn.addEventListener('click', async () => {
      if (editorState.saving) return;
      setError('');
      setSaving(true, 'Compressing...');

      let uploadedPath = '';
      const uid = getSession()?.userId;
      const epoch = activeEpoch;
      try {
        if (!uid) throw new Error('Your session ended. Please sign in again.');

        // 1. Compress in browser to 512x512 WebP (~50-150 KB)
        const webpBlob = await renderOptimizedWebP(decoded, VIEWPORT_PX, editorState);
        if (!isRequestStillCurrent(uid, epoch)) throw new Error('Your session changed. Please try again.');

        // 2. Upload optimized WebP under authenticated user UUID
        uploadedPath = `${uid}/pfp_${generateUniqueId()}.webp`;

        setSaving(true, 'Uploading...');
        await uploadWebpToStorage(uploadedPath, webpBlob);
        if (!isRequestStillCurrent(uid, epoch)) throw new Error('Your session changed. Please try again.');

        // 3. Commit atomically via Edge Function (validates WebP, rotates oldest if > 3, updates profile)
        setSaving(true, 'Saving...');
        const data = await callManagePfp({
          action: 'commit',
          storage_path: uploadedPath
        });
        uploadedPath = ''; // committed — do not clean up!
        if (!isRequestStillCurrent(uid, epoch)) return;
        applyServerResult(data, true, uid, epoch);
        setSaving(false, 'Save Picture');
        closeEditor();
        bridge.showToast?.('Profile picture updated!');
      } catch (err) {
        if (uploadedPath && isRequestStillCurrent(uid, epoch)) {
          await tryCleanupOrphanStorageObject(uploadedPath);
        }
        if (isRequestStillCurrent(uid, epoch)) {
          setSaving(false, 'Save Picture');
          setError(String(err?.message || 'Failed to upload profile picture.'));
        }
      }
    });

    editorCleanup = () => {
      window.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      decoded.dispose();
    };

    renderFrame();
  }

  function renderSectionHtml() {
    ensureUserCacheFresh();
    const session = getSession();
    if (!session?.userId) {
      return `
        <div class="pfp-section">
          <div class="pfp-guest-note">Sign in to upload a custom profile picture.</div>
        </div>
      `;
    }

    const items = cache.history.slice(0, PFP_MAX_SAVED);
    return `
      <div class="pfp-section">
        <div class="pfp-section-head">
          <button
            type="button"
            class="pfp-upload-btn"
            id="btn-pfp-upload"
            ${activeBusy ? 'disabled' : ''}
          >
            ${activeBusy ? 'Working…' : 'Upload'}
          </button>
          <input
            type="file"
            id="inp-pfp-file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            style="display:none;"
          />
        </div>

        ${cache.error ? `<div class="pfp-inline-error"><span>${esc(cache.error)}</span><button type="button" class="pfp-retry-btn" id="btn-pfp-retry" ${cache.loading ? 'disabled' : ''}>Retry</button></div>` : ''}

        ${
          cache.loading && items.length === 0
            ? `<div class="pfp-empty-note">Loading…</div>`
            : items.length === 0
            ? ''
            : `
              <div class="pfp-history-grid">
                ${items
                  .map((item, idx) => {
                    const url = isSafeHttpsUrl(item.public_url) ? item.public_url : '';
                    const activeProfileUrl = bridge.getCurrentAvatarUrl?.() || null;
                    const hasActiveCustom = items.some(
                      (x) =>
                        x.is_current &&
                        activeProfileUrl &&
                        (isMatchingPfpUrl(x.public_url, activeProfileUrl) || isMatchingPfpUrl(x.storage_path, activeProfileUrl))
                    );
                    const matchesActiveProfile = Boolean(
                      activeProfileUrl &&
                        (isMatchingPfpUrl(url, activeProfileUrl) || isMatchingPfpUrl(item.storage_path, activeProfileUrl))
                    );
                    // Never show Restore for the user's current active profile picture
                    const isCurrent = Boolean(
                      matchesActiveProfile || (item.is_current && !activeProfileUrl && !items.some((x) => !x.is_current && matchesActiveProfile))
                    );
                    const isServerCurrent = Boolean(item.is_current);
                    const slotLabel = isCurrent
                      ? 'Active'
                      : hasActiveCustom
                      ? `Previous ${idx}`
                      : `Saved ${idx + 1}`;
                    const proxyUrl = url ? buildImageProxyUrl(url) : '';
                    const useProxyFirst = Boolean(proxyUrl && shouldPreferImageProxy());
                    const primaryThumbUrl = useProxyFirst ? proxyUrl : url;
                    const altThumbUrl = useProxyFirst ? url : proxyUrl;
                    const thumbErrAttr = useProxyFirst
                      ? `if(!this.dataset.altTried&&this.dataset.proxySrc){this.dataset.altTried='1';this.src=this.dataset.proxySrc;}`
                      : `if(!this.dataset.proxied&&this.dataset.proxySrc){this.dataset.proxied='1';if(window.__auRememberPfpProxy)window.__auRememberPfpProxy();this.src=this.dataset.proxySrc;}`;
                    const hideRestore = isCurrent || (isServerCurrent && (!activeProfileUrl || matchesActiveProfile));
                    return `
                      <div class="pfp-history-card ${isCurrent ? 'is-current' : ''}">
                        <div class="pfp-history-ring">
                          ${
                            primaryThumbUrl
                              ? `<img src="${esc(primaryThumbUrl)}" data-proxy-src="${esc(altThumbUrl)}" onerror="${thumbErrAttr}" alt="${esc(slotLabel)}" loading="lazy" decoding="async" />`
                              : `<span class="pfp-history-missing">?</span>`
                          }
                          ${isCurrent ? `<span class="pfp-current-badge">✓</span>` : ''}
                        </div>
                        <div class="pfp-history-label">${esc(slotLabel)}</div>
                        <div class="pfp-history-actions">
                          ${
                            hideRestore
                              ? `<span class="pfp-active-tag">Current</span>`
                              : `<button type="button" class="pfp-mini-btn restore" data-pfp-restore="${esc(item.id)}" ${activeBusy ? 'disabled' : ''}>Restore</button>`
                          }
                          <button
                            type="button"
                            class="pfp-mini-btn danger"
                            data-pfp-delete="${esc(item.id)}"
                            title="Delete picture"
                            ${activeBusy ? 'disabled' : ''}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </div>
    `;
  }

  function bindSectionEvents(rootEl = document) {
    const uploadBtn = rootEl.querySelector('#btn-pfp-upload');
    const fileInput = rootEl.querySelector('#inp-pfp-file');
    if (uploadBtn && fileInput) {
      uploadBtn.onclick = () => {
        if (activeBusy) return;
        fileInput.value = '';
        fileInput.click();
      };
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        await openEditorForFile(file);
      };
    }

    rootEl.querySelectorAll('[data-pfp-restore]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute('data-pfp-restore');
        if (id) restorePfp(id);
      };
    });

    const retryBtn = rootEl.querySelector('#btn-pfp-retry');
    if (retryBtn) {
      retryBtn.onclick = () => {
        edgeFnUnavailable = false;
        loadHistory({ force: true });
      };
    }

    rootEl.querySelectorAll('[data-pfp-delete]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute('data-pfp-delete');
        if (id) deletePfp(id);
      };
    });
  }

  function invalidateCache() {
    activeEpoch += 1;
    activeBusy = false;
    closeEditor();
    cache = {
      userId: null,
      history: [],
      current: null,
      loadedAt: 0,
      loading: false,
      error: ''
    };
  }

  return {
    getState,
    loadHistory,
    openEditorForFile,
    closeEditor,
    restorePfp,
    deletePfp,
    renderSectionHtml,
    bindSectionEvents,
    invalidateCache
  };
}
