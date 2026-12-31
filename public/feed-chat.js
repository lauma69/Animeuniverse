// ============================================================================
// ANIME UNIVERSE — Universal Feed Chat Module (Full Live Chat Feature Parity)
// Independent global realtime room (feed_chat_messages / feed_chat_reactions)
// sharing the exact Anime Universe Live Chat customization & social ecosystem:
// - Community custom emojis (animated GIF/WebP/PNG + Top strip + usage sync)
//   & Standard Unicode emojis + live composer preview + solo sticker sizing
// - @User tagging & mentions (local + search_mentionable_users, 5-tag cap,
//   keyboard-navigable dropdown, clickable @mention badges)
// - Avatar frames (composite avatar_X|frame_Y resolution + live sync)
// - Comment decorations (FULL / MINIMAL / CLASSIC modes, viewer-relative
//   artwork mirroring, auto WCAG cloud color palettes)
// - Decorated reply quotes, reply banners, reactions, edit/delete, context menus
//   (desktop right-click + mobile 450ms long-press), reel cards & notifications
// ============================================================================

import { isValidYouTubeId, sanitizeReelThumbUrl } from './feed-reels.js?v=2.99.63';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YUKI_MENTION_RE = /(?:^|[^A-Za-z0-9_])@yuki(?![A-Za-z0-9_])/i;
const YUKI_DEFAULT_AVATAR = '/assets/aistudio/here_c80bf7f0.png';

function safeYukiAvatarSrc(raw) {
  const s = String(raw || '').trim();
  if (!s) return YUKI_DEFAULT_AVATAR;
  if (s.startsWith('/assets/aistudio/')) return s;
  if (s.startsWith('/assets/yuki-')) return YUKI_DEFAULT_AVATAR;
  if (/^https:\/\/[^\s<>"']+$/i.test(s)) return s;
  return YUKI_DEFAULT_AVATAR;
}

function encodeYukiReplyMarker({ askedBy = 'Member', emotion = 'smug', expr = '', text = '' } = {}) {
  const cleanUser = String(askedBy || 'Member').replace(/[|\[\]\r\n]+/g, ' ').trim().slice(0, 40) || 'Member';
  const cleanEmotion = String(emotion || 'smug').replace(/[|\[\]\r\n]+/g, '').trim().slice(0, 24) || 'smug';
  const cleanExpr = safeYukiAvatarSrc(expr);
  const header = `[yuki_reply:${cleanUser}|${cleanEmotion}|${cleanExpr}]`;
  const maxBodyLen = Math.max(80, 1980 - header.length);
  const cleanBody = String(text || '').trim().slice(0, maxBodyLen);
  return `${header}${cleanBody}`;
}

function parseYukiReplyMarker(rawText) {
  const s = String(rawText || '').trim();
  const m = s.match(/^\[yuki_reply:([^|\]]*)\|([^|\]]*)\|([^\]]*)\]\s*([\s\S]*)$/i);
  if (!m) return null;
  const body = String(m[4] || '').trim();
  if (!body) return null;
  return {
    askedBy: String(m[1] || 'Member').trim(),
    emotion: String(m[2] || 'smug').trim(),
    expr: safeYukiAvatarSrc(m[3]),
    text: body
  };
}

function stripYukiReplyMarkerForPreview(rawText) {
  const parsed = parseYukiReplyMarker(rawText);
  return parsed ? `Yuki: ${parsed.text}` : String(rawText || '');
}

export function isValidUuid(val) {
  return UUID_RE.test(String(val || '').trim());
}

/**
 * Builds the database-efficient RPC payload for sharing a reel into chat.
 * When a canonical feed_reels UUID exists, ONLY message_type='reel' + reel_id
 * are sent — zero duplicated URLs, thumbnails, titles, or JSON blobs.
 */
export function buildLightweightReelSharePayload({
  content = '',
  replyTo = null,
  reel = null,
  clientNonce = null,
  taggedUserIds = []
} = {}) {
  const cleanText = String(content || '').trim();
  const base = {
    p_content: cleanText,
    p_reply_to: replyTo || null,
    p_client_nonce: clientNonce || null
  };

  if (Array.isArray(taggedUserIds) && taggedUserIds.length > 0) {
    base.p_tagged_user_ids = taggedUserIds;
  }

  if (!reel || typeof reel !== 'object') {
    return {
      ...base,
      p_message_type: 'text',
      p_reel_id: null,
      p_shared_reel: null
    };
  }

  const candidateId = String(reel.id || reel.reel_id || '').trim();
  if (isValidUuid(candidateId)) {
    return {
      ...base,
      p_message_type: 'reel',
      p_reel_id: candidateId,
      p_shared_reel: null
    };
  }

  // Fallback for a live-discovered reel not yet persisted in feed_reels:
  // Server RPC registers ONE canonical row in feed_reels and stores ONLY reel_id (shared_reel=NULL).
  const ytId = String(reel.youtube_id || '').trim();
  return {
    ...base,
    p_message_type: 'reel',
    p_reel_id: null,
    p_shared_reel: isValidYouTubeId(ytId)
      ? {
          youtube_id: ytId,
          title: String(reel.title || 'Anime Reel').slice(0, 200),
          channel_title: String(reel.channel_title || 'Creator').slice(0, 120),
          channel_id: String(reel.channel_id || '').slice(0, 80),
          category: String(reel.category || reel.content_type || 'anime_edit').slice(0, 40),
          is_vertical: reel.is_vertical !== false
        }
      : null
  };
}

/**
 * Normalizes a chat message's reel reference (joined from feed_reels or unavailable).
 */
export function resolveMessageReelView(msg) {
  if (!msg || msg.deleted_at) return null;
  const sr = msg.shared_reel;
  if (sr && typeof sr === 'object') {
    if (sr.unavailable === true) {
      return { unavailable: true, reel_id: msg.reel_id || sr.reel_id || sr.id || null };
    }
    const ytId = String(sr.youtube_id || '').trim();
    if (isValidYouTubeId(ytId)) {
      return {
        ...sr,
        id: msg.reel_id || sr.id || sr.reel_id || null,
        reel_id: msg.reel_id || sr.reel_id || sr.id || null,
        youtube_id: ytId,
        unavailable: false
      };
    }
    return { unavailable: true, reel_id: msg.reel_id || sr.reel_id || null };
  }
  if (msg.message_type === 'reel' || msg.reel_id) {
    return { unavailable: true, reel_id: msg.reel_id || null };
  }
  return null;
}

const QUICK_REACTIONS = ['❤️', '😂', '🔥', '😮', '👏', '🎬'];
const STANDARD_EMOJIS = [
  '😀', '😂', '🥹', '😍', '🤩', '😎', '😭', '😪', '😤', '🤯', '🤔', '😏', '😌', '🥰', '😴',
  '🔥', '✨', '⭐', '💫', '❤️', '🧡', '💛', '💜', '🖤', '💯', '👏', '🙌', '👍', '👎', '🫡',
  '👀', '🎬', '🎵', '🎧', '⚔️', '🌸', '🌙', '⚡', '🍿', '🎉', '💀', '🙏', '🫶', '🎮',
  '🏳️‍🌈', '🏳️', '🏴', '⬛', '⬜', '🔴', '🟡', '🟢', '🔵', '🟣', '💎', '👑', '✅', '❌'
];

function makeNonce() {
  try {
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch (_) {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

function formatClockTime(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch (_) {
    return '';
  }
}

function formatDayLabel(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((startToday - startTarget) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    return d.toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined
    });
  } catch (_) {
    return '';
  }
}

function dayKey(iso) {
  try {
    const d = new Date(iso);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  } catch (_) {
    return '';
  }
}

export function createFeedChatController(bridge) {
  const state = {
    active: false,
    messages: [], // chronological ASC: oldest -> newest
    hasMore: true,
    loadingInitial: false,
    loadingOlder: false,
    error: '',
    offline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
    wsStatus: 'disconnected', // 'connected' | 'connecting' | 'disconnected'

    // Composer & interactive states
    draft: '',
    taggedUsers: [], // [{ id, username, avatar_key }]
    mentionState: {
      active: false,
      query: '',
      start: -1,
      end: -1,
      users: [],
      selectedIdx: 0
    },
    replyTo: null, // { messageId, authorUserId, senderName, previewText, stickerCode, decorationId, hasReel }
    editingMessageId: null,
    editingDraft: '',
    emojiPickerOpen: false,
    emojiMode: 'community', // 'community' | 'standard'
    activeEmojiGroupKey: '__standard__',
    contextMenu: null, // { messageId, x, y }
    reportTargetId: null,
    reportReason: '',
    reportSubmitting: false,
    blockedPanelOpen: false,
    blockedUsers: [], // [{ blocked_user_id, username }]
    blockedSet: new Set(),

    // Unread & scroll tracking
    unreadCount: 0,
    unseenWhileScrolledUp: 0,
    isNearBottom: true,
    savedScrollTop: null,
    hasSavedScroll: false,
    firstUnreadMessageId: null,
    pendingJumpMessageId: null,
    highlightMessageId: null,
    suppressNextClick: false,
    yukiThinking: false,
    yukiThinkingFor: ''
  };

  let containerEl = null;
  let ws = null;
  let wsHeartbeat = null;
  let wsReconnectTimer = null;
  let wsRefCounter = 1;

  let emojiCharScrollLeft = 0;
  let emojiSectionsScrollTop = 0;
  let emojiSpySuppressUntil = 0;
  let lastChatCaret = null;
  let profileCache = new Map();
  let reelRefCache = new Map(); // reel_id UUID -> canonical feed_reels metadata
  let onOpenReel = null;
  let onUnreadChange = null;
  let onBackToMessages = null;
  let onMessageUser = null;
  let viewportCleanup = null;
  let globalClickCleanup = null;
  let markReadTimer = null;
  let mentionSearchTimer = null;
  let mentionSearchSeq = 0;
  let onlineBound = null;
  let offlineBound = null;
  let suppressAutoLoadUntil = 0;

  function suppressAutoLoad(ms = 450) {
    suppressAutoLoadUntil = Math.max(suppressAutoLoadUntil, Date.now() + ms);
  }

  function focusInputNoScroll(el, selStart = null, selEnd = null) {
    if (!el) return;
    try {
      el.focus({ preventScroll: true });
    } catch (_) {
      try { el.focus(); } catch (__) {}
    }
    if (typeof selStart === 'number' && typeof selEnd === 'number') {
      try { el.setSelectionRange(selStart, selEnd); } catch (_) {}
    }
  }

  function cacheReelFromMessage(msg) {
    if (!msg || msg.deleted_at) return;
    const sr = msg.shared_reel;
    const rid = String(msg.reel_id || sr?.reel_id || sr?.id || '').trim();
    if (isValidUuid(rid) && sr && sr.unavailable !== true && isValidYouTubeId(sr.youtube_id)) {
      reelRefCache.set(rid, {
        id: rid,
        reel_id: rid,
        youtube_id: sr.youtube_id,
        title: sr.title || 'Anime Reel',
        channel_title: sr.channel_title || 'Creator',
        channel_id: sr.channel_id || '',
        thumbnail_url: sanitizeReelThumbUrl(sr.thumbnail_url, sr.youtube_id),
        category: sr.category || sr.content_type || 'anime_edit',
        content_type: sr.content_type || sr.category || 'anime_edit',
        is_vertical: sr.is_vertical !== false,
        source: sr.source || 'youtube',
        unavailable: false
      });
    }
  }

  async function resolveReelReference(reelId, fallbackSharedReel = null) {
    const rid = String(reelId || '').trim();
    if (isValidUuid(rid)) {
      if (reelRefCache.has(rid)) return reelRefCache.get(rid);
      try {
        const rows = await bridge.supabaseRequest(
          `/rest/v1/feed_reels?id=eq.${encodeURIComponent(rid)}&select=id,youtube_id,title,channel_title,channel_id,thumbnail_url,category,is_vertical,is_available&limit=1`,
          'GET'
        );
        const r = Array.isArray(rows) ? rows[0] : null;
        if (r && r.is_available !== false && isValidYouTubeId(r.youtube_id)) {
          const entry = {
            id: r.id,
            reel_id: r.id,
            youtube_id: r.youtube_id,
            title: r.title || 'Anime Reel',
            channel_title: r.channel_title || 'Creator',
            channel_id: r.channel_id || '',
            thumbnail_url: sanitizeReelThumbUrl(r.thumbnail_url, r.youtube_id),
            category: r.category || 'anime_edit',
            content_type: r.category || 'anime_edit',
            is_vertical: r.is_vertical !== false,
            source: 'youtube',
            unavailable: false
          };
          reelRefCache.set(rid, entry);
          return entry;
        }
        return { id: rid, reel_id: rid, unavailable: true };
      } catch (_) {
        if (fallbackSharedReel && isValidYouTubeId(fallbackSharedReel.youtube_id)) {
          return { ...fallbackSharedReel, id: rid, reel_id: rid, unavailable: false };
        }
        return { id: rid, reel_id: rid, unavailable: true };
      }
    }
    if (fallbackSharedReel && typeof fallbackSharedReel === 'object') {
      return fallbackSharedReel;
    }
    return { unavailable: true, reel_id: null };
  }

  function esc(v) {
    return bridge.escapeHtml(String(v ?? ''));
  }

  function buildYukiAvatarImgHtml(srcUrl, extraStyle = '') {
    const safe = safeYukiAvatarSrc(srcUrl);
    const primary = safe.startsWith('/')
      ? safe
      : (typeof bridge.buildImageProxyUrl === 'function' ? (bridge.buildImageProxyUrl(safe) || safe) : safe);
    const styleAttr = extraStyle ? ` style="${extraStyle}"` : '';
    return `<img class="au-yuki-chat-avatar" src="${esc(primary)}" alt="Yuki"${styleAttr} onerror="if(this.dataset.fb)return;this.dataset.fb='1';this.src='${YUKI_DEFAULT_AVATAR}'" />`;
  }

  function currentUserId() {
    return bridge.getSession()?.userId || null;
  }

  function isAdmin() {
    const p = bridge.getProfile();
    return Boolean(p?.isAdmin || p?.role === 'admin');
  }

  function normalizeAvatarKey(rawKey, rawUrl = '', rawFrame = '') {
    if (typeof bridge.normalizeAvatarCompositeKey === 'function') {
      return bridge.normalizeAvatarCompositeKey(rawKey, rawUrl, rawFrame);
    }
    const base = String(rawKey || 'avatar_1').trim() || 'avatar_1';
    const frame = String(rawFrame || '').trim();
    return frame && !base.includes('|') ? `${base}|${frame}` : base;
  }

  function normDecId(rawId) {
    if (typeof bridge.normalizeCommentDecorationId === 'function') {
      return bridge.normalizeCommentDecorationId(rawId);
    }
    const s = String(rawId || '').trim();
    return s || null;
  }

  function resolveEffectiveDecorationId(userId, fallbackId = null) {
    const uid = String(userId || '').trim();
    const me = currentUserId();
    if (uid && me && uid === me) {
      const p = bridge.getProfile();
      return normDecId(p?.commentDecorationId ?? fallbackId);
    }
    if (uid && profileCache.has(uid)) {
      const cached = profileCache.get(uid);
      if (cached && cached.comment_decoration_id !== undefined) {
        return normDecId(cached.comment_decoration_id);
      }
    }
    return normDecId(fallbackId);
  }

  function notifyUnread() {
    if (typeof onUnreadChange === 'function') {
      onUnreadChange(state.unreadCount);
    }
  }

  function hydrateEmojis() {
    if (typeof bridge.hydrateVisibleEmojiNodes === 'function') {
      bridge.hydrateVisibleEmojiNodes();
    }
  }

  async function resolveProfile(uid) {
    if (!uid) {
      return {
        username: 'Member',
        avatar_key: 'avatar_1',
        avatar_url: null,
        avatar_frame: null,
        comment_decoration_id: null
      };
    }
    const me = currentUserId();
    if (me && uid === me) {
      const p = bridge.getProfile();
      const own = {
        username: p?.username || bridge.getSession()?.username || 'You',
        avatar_key: normalizeAvatarKey(p?.avatarKey || 'avatar_1', p?.avatarUrl || '', p?.avatarFrame || ''),
        avatar_url: p?.avatarUrl || null,
        avatar_frame: p?.avatarFrame || null,
        comment_decoration_id: normDecId(p?.commentDecorationId)
      };
      profileCache.set(uid, own);
      return own;
    }
    if (profileCache.has(uid)) return profileCache.get(uid);
    try {
      const rows = await bridge.supabaseRequest(
        `/rest/v1/profiles?id=eq.${encodeURIComponent(uid)}&select=id,username,avatar_key,avatar_url,avatar_frame,comment_decoration_id&limit=1`,
        'GET'
      );
      const p = Array.isArray(rows) ? rows.find((row) => row && row.id === uid) : null;
      if (p) {
        const resolved = {
          username: p.username || 'Member',
          avatar_key: normalizeAvatarKey(p.avatar_key, p.avatar_url, p.avatar_frame),
          avatar_url: p.avatar_url || null,
          avatar_frame: p.avatar_frame || null,
          comment_decoration_id: normDecId(p.comment_decoration_id)
        };
        if (currentUserId() === me) {
          profileCache.set(uid, resolved);
        }
        return resolved;
      }
    } catch (_) {}
    return {
      username: 'Member',
      avatar_key: 'avatar_1',
      avatar_url: null,
      avatar_frame: null,
      comment_decoration_id: null
    };
  }

  function cacheProfilesFromList(list) {
    for (const m of list || []) {
      if (m?.user_id && m?.username) {
        const existing = profileCache.get(m.user_id);
        const normKey = normalizeAvatarKey(m.avatar_key, m.avatar_url, m.avatar_frame);
        const incomingDec = m.comment_decoration_id !== undefined ? normDecId(m.comment_decoration_id) : undefined;
        profileCache.set(m.user_id, {
          username: m.username,
          avatar_key: normKey.includes('|') || !existing?.avatar_key?.includes('|') ? normKey : existing.avatar_key,
          avatar_url: m.avatar_url ?? existing?.avatar_url ?? null,
          avatar_frame: m.avatar_frame ?? existing?.avatar_frame ?? null,
          comment_decoration_id:
            incomingDec !== undefined ? incomingDec : (existing?.comment_decoration_id ?? null)
        });
      }
    }
  }

  async function hydrateReferencedProfiles(list) {
    const missingIds = new Set();
    const me = currentUserId();
    for (const m of list || []) {
      const replyUid = m?.reply_to?.authorUserId || m?.reply_to?.author_user_id;
      if (replyUid && replyUid !== me && !profileCache.has(replyUid)) {
        missingIds.add(replyUid);
      }
      if (m?.user_id && m.user_id !== me && m.comment_decoration_id === undefined && !profileCache.has(m.user_id)) {
        missingIds.add(m.user_id);
      }
    }
    if (missingIds.size === 0) return;
    try {
      const ids = Array.from(missingIds).slice(0, 30);
      const rows = await bridge.supabaseRequest(
        `/rest/v1/profiles?id=in.(${ids.map((id) => encodeURIComponent(id)).join(',')})&select=id,username,avatar_key,avatar_url,avatar_frame,comment_decoration_id`,
        'GET'
      );
      if (Array.isArray(rows)) {
        for (const p of rows) {
          if (!p?.id) continue;
          const prev = profileCache.get(p.id);
          profileCache.set(p.id, {
            username: p.username || prev?.username || 'Member',
            avatar_key: normalizeAvatarKey(p.avatar_key, p.avatar_url !== undefined ? p.avatar_url : prev?.avatar_url, p.avatar_frame),
            avatar_url: p.avatar_url !== undefined ? (p.avatar_url || null) : (prev?.avatar_url ?? null),
            avatar_frame: p.avatar_frame !== undefined ? (p.avatar_frame || null) : (prev?.avatar_frame ?? null),
            comment_decoration_id: p.comment_decoration_id !== undefined ? normDecId(p.comment_decoration_id) : (prev?.comment_decoration_id ?? null)
          });
        }
      }
    } catch (_) {}
  }

  async function loadBlockedUsers() {
    if (!currentUserId()) return;
    try {
      const rows = await bridge.supabaseRequest('/rest/v1/feed_chat_blocks?select=blocked_user_id', 'GET');
      if (Array.isArray(rows)) {
        state.blockedSet = new Set(rows.map((r) => r.blocked_user_id).filter(Boolean));
        const ids = Array.from(state.blockedSet);
        if (ids.length > 0) {
          const profs = await bridge.supabaseRequest(
            `/rest/v1/profiles?id=in.(${ids.map((id) => encodeURIComponent(id)).join(',')})&select=id,username`,
            'GET'
          ).catch(() => []);
          const nameMap = new Map((Array.isArray(profs) ? profs : []).map((p) => [p.id, p.username]));
          state.blockedUsers = ids.map((id) => ({ blocked_user_id: id, username: nameMap.get(id) || 'Blocked Member' }));
        } else {
          state.blockedUsers = [];
        }
      }
    } catch (_) {}
  }

  async function refreshUnreadCount() {
    if (!currentUserId()) {
      state.unreadCount = 0;
      notifyUnread();
      return 0;
    }
    try {
      const res = await bridge.supabaseRequest('/rest/v1/rpc/get_feed_chat_unread_count', 'POST', {});
      const count = Number(res?.unread_count || 0);
      state.unreadCount = state.active && state.isNearBottom ? 0 : count;
      notifyUnread();
      return state.unreadCount;
    } catch (_) {
      return state.unreadCount;
    }
  }

  function scheduleMarkRead() {
    if (!currentUserId() || !state.active) return;
    if (markReadTimer) clearTimeout(markReadTimer);
    markReadTimer = setTimeout(async () => {
      markReadTimer = null;
      const last = [...state.messages].reverse().find((m) => m && !m._pending && m.id && !String(m.id).startsWith('tmp-'));
      state.unreadCount = 0;
      state.unseenWhileScrolledUp = 0;
      notifyUnread();
      try {
        await bridge.supabaseRequest('/rest/v1/rpc/mark_feed_chat_read', 'POST', {
          p_last_message_id: last ? last.id : null
        });
        if (typeof bridge.onFeedChatMarkedRead === 'function') {
          bridge.onFeedChatMarkedRead();
        }
      } catch (_) {}
    }, 350);
  }

  async function fetchMessagesPage(initial = false) {
    if (!currentUserId()) {
      state.loadingInitial = false;
      state.messages = [];
      render();
      return;
    }
    if (initial) {
      state.loadingInitial = true;
      state.error = '';
      render();
    } else {
      if (state.loadingOlder || !state.hasMore || state.messages.length === 0) return;
      state.loadingOlder = true;
      renderMessagesListInPlace();
    }

    const scroller = containerEl?.querySelector('.au-chat-messages');
    const prevScrollHeight = scroller ? scroller.scrollHeight : 0;
    const prevScrollTop = scroller ? scroller.scrollTop : 0;

    try {
      const oldest = !initial && state.messages.length > 0 ? state.messages[0]?.created_at : null;
      const res = await bridge.supabaseRequest('/rest/v1/rpc/get_feed_chat_messages', 'POST', {
        p_limit: 30,
        p_before_created_at: oldest
      });
      const incoming = Array.isArray(res?.messages) ? res.messages : [];
      cacheProfilesFromList(incoming);
      incoming.forEach(cacheReelFromMessage);
      await hydrateReferencedProfiles(incoming);

      if (initial) {
        state.messages = incoming;
      } else {
        const existingIds = new Set(state.messages.map((m) => m.id));
        const prepended = incoming.filter((m) => m?.id && !existingIds.has(m.id));
        state.messages = [...prepended, ...state.messages];
      }
      state.hasMore = Boolean(res?.has_more);
      state.error = '';
    } catch (err) {
      const rawMsg = String(err?.message || '');
      const isJwtErr = /invalid jwt|jwt expired|session expired|unauthorized|401/i.test(rawMsg);
      const friendlyMsg = isJwtErr
        ? 'Your session expired. Tap Retry or sign in again to reconnect to Feed Chat.'
        : (rawMsg || 'Unable to load Feed Chat messages.');
      if (initial) {
        state.error = friendlyMsg;
      } else {
        bridge.showToast(isJwtErr ? friendlyMsg : (rawMsg || 'Could not load older messages.'), true);
      }
    } finally {
      state.loadingInitial = false;
      state.loadingOlder = false;
      if (initial) {
        suppressAutoLoad(650);
        render();
        if (state.pendingJumpMessageId) {
          const jumpId = state.pendingJumpMessageId;
          state.pendingJumpMessageId = null;
          setTimeout(() => scrollToMessageById(jumpId), 80);
        } else {
          scrollToBottom(false);
        }
        scheduleMarkRead();
      } else {
        suppressAutoLoad(500);
        renderMessagesListInPlace({ skipScrollRestore: true });
        const nextScroller = containerEl?.querySelector('.au-chat-messages');
        if (nextScroller && prevScrollHeight > 0) {
          const delta = nextScroller.scrollHeight - prevScrollHeight;
          nextScroller.scrollTop = Math.max(0, prevScrollTop + delta);
        }
      }
    }
  }

  function disconnectRealtime() {
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    if (wsHeartbeat) {
      clearInterval(wsHeartbeat);
      wsHeartbeat = null;
    }
    if (ws) {
      try {
        ws.onclose = null;
        ws.onerror = null;
        ws.onmessage = null;
        ws.close();
      } catch (_) {}
      ws = null;
    }
    state.wsStatus = 'disconnected';
  }

  function ensureRealtimeConnected() {
    const token = bridge.getSession()?.accessToken;
    const uid = currentUserId();
    if (!token || !uid) {
      disconnectRealtime();
      return;
    }
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    disconnectRealtime();

    const baseUrl = bridge.getVaultBaseUrl();
    const pubKey = bridge.getVaultPublicKey();
    if (!baseUrl || !baseUrl.startsWith('http')) return;

    state.wsStatus = 'connecting';
    syncConnectionPill();

    const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(pubKey)}&vsn=1.0.0`;
    try {
      const socket = new WebSocket(wsUrl);
      ws = socket;
      const topic = 'realtime:public:feed_chat_global';

      let lastSentToken = token;
      socket.onopen = () => {
        const freshToken = bridge.getSession()?.accessToken || token;
        lastSentToken = freshToken;
        state.wsStatus = 'connected';
        syncConnectionPill();
        socket.send(JSON.stringify({
          topic,
          event: 'phx_join',
          payload: {
            config: {
              broadcast: { self: false },
              presence: { key: '' },
              postgres_changes: [
                { event: '*', schema: 'public', table: 'feed_chat_messages' },
                { event: '*', schema: 'public', table: 'feed_chat_reactions' },
                { event: 'UPDATE', schema: 'public', table: 'profiles' }
              ]
            },
            access_token: freshToken
          },
          ref: String(wsRefCounter++)
        }));
        socket.send(JSON.stringify({
          topic,
          event: 'access_token',
          payload: { access_token: freshToken },
          ref: String(wsRefCounter++)
        }));

        wsHeartbeat = setInterval(() => {
          if (socket.readyState === 1) {
            const latestToken = bridge.getSession()?.accessToken;
            if (latestToken && latestToken !== lastSentToken) {
              lastSentToken = latestToken;
              socket.send(JSON.stringify({
                topic,
                event: 'access_token',
                payload: { access_token: latestToken },
                ref: String(wsRefCounter++)
              }));
            }
            socket.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(wsRefCounter++) }));
          }
        }, 25000);
      };

      socket.onmessage = async (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg?.event !== 'postgres_changes' || !msg?.payload?.data) return;
          const data = msg.payload.data;
          const evType = String(data.type || '').toUpperCase();
          const table = String(data.table || '');
          const rec = data.record || null;
          const oldRec = data.old_record || null;

          if (table === 'feed_chat_messages') {
            await handleRealtimeMessageEvent(evType, rec, oldRec);
          } else if (table === 'feed_chat_reactions') {
            await handleRealtimeReactionEvent(evType, rec, oldRec);
          } else if (table === 'profiles' && evType === 'UPDATE' && rec?.id) {
            const prevProf = profileCache.get(rec.id) || {};
            const nextAvatarUrl = rec.avatar_url !== undefined ? (rec.avatar_url || null) : (prevProf.avatar_url ?? null);
            const nextAvatarFrame = rec.avatar_frame !== undefined ? (rec.avatar_frame || null) : (prevProf.avatar_frame ?? null);
            const rawKey = rec.avatar_key !== undefined ? rec.avatar_key : prevProf.avatar_key;
            const nextComposite = normalizeAvatarKey(rawKey, nextAvatarUrl, nextAvatarFrame);
            const nextDecId = rec.comment_decoration_id !== undefined
              ? normDecId(rec.comment_decoration_id)
              : (prevProf.comment_decoration_id ?? null);
            const nextName = rec.username || prevProf.username || 'Member';
            profileCache.set(rec.id, {
              username: nextName,
              avatar_key: nextComposite,
              avatar_url: nextAvatarUrl,
              avatar_frame: nextAvatarFrame,
              comment_decoration_id: nextDecId
            });
            let touched = false;
            state.messages = state.messages.map((m) => {
              let changed = false;
              let nextMsg = m;
              if (m.user_id === rec.id) {
                changed = true;
                nextMsg = {
                  ...nextMsg,
                  username: nextName,
                  avatar_key: nextComposite,
                  avatar_url: nextAvatarUrl,
                  avatar_frame: nextAvatarFrame,
                  comment_decoration_id: nextDecId
                };
              }
              if (nextMsg.reply_to && (nextMsg.reply_to.authorUserId === rec.id || nextMsg.reply_to.author_user_id === rec.id)) {
                changed = true;
                nextMsg = {
                  ...nextMsg,
                  reply_to: {
                    ...nextMsg.reply_to,
                    senderName: nextName,
                    decorationId: nextDecId
                  }
                };
              }
              if (changed) touched = true;
              return nextMsg;
            });
            if (touched && state.active) renderMessagesListInPlace();
          }
        } catch (_) {}
      };

      socket.onerror = () => {
        state.wsStatus = 'disconnected';
        syncConnectionPill();
      };

      socket.onclose = () => {
        if (ws !== socket) return;
        ws = null;
        if (wsHeartbeat) {
          clearInterval(wsHeartbeat);
          wsHeartbeat = null;
        }
        state.wsStatus = 'disconnected';
        syncConnectionPill();
        if (bridge.getSession()?.accessToken && !state.offline) {
          wsReconnectTimer = setTimeout(() => {
            ensureRealtimeConnected();
            if (state.active) fetchMessagesPage(true);
          }, 3500);
        }
      };
    } catch (_) {
      state.wsStatus = 'disconnected';
      syncConnectionPill();
    }
  }

  async function handleRealtimeMessageEvent(evType, rec, oldRec) {
    const uid = currentUserId();
    if (evType === 'INSERT' && rec?.id) {
      if (state.blockedSet.has(rec.user_id)) return;
      const existingIdx = state.messages.findIndex(
        (m) => m.id === rec.id || (rec.client_nonce && m.client_nonce === rec.client_nonce)
      );
      const prof = await resolveProfile(rec.user_id);
      let resolvedSharedReel = rec.deleted_at ? null : rec.shared_reel || null;
      if (!rec.deleted_at && (rec.message_type === 'reel' || rec.reel_id)) {
        resolvedSharedReel = await resolveReelReference(rec.reel_id, rec.shared_reel);
      }
      const hydrated = {
        ...rec,
        message_type: rec.deleted_at ? 'text' : (rec.message_type || (rec.reel_id || resolvedSharedReel ? 'reel' : 'text')),
        reel_id: rec.deleted_at ? null : (rec.reel_id || null),
        shared_reel: resolvedSharedReel,
        username: prof.username,
        avatar_key: prof.avatar_key,
        avatar_url: prof.avatar_url,
        avatar_frame: prof.avatar_frame,
        comment_decoration_id: prof.comment_decoration_id,
        mentions: Array.isArray(rec.mentions) ? rec.mentions : [],
        reactions: existingIdx >= 0 ? (state.messages[existingIdx].reactions || []) : [],
        _pending: false,
        _failed: false
      };
      cacheReelFromMessage(hydrated);

      if (existingIdx >= 0) {
        state.messages[existingIdx] = hydrated;
      } else {
        state.messages.push(hydrated);
        if (rec.user_id !== uid) {
          const ownProfile = bridge.getProfile?.();
          const ownName = String(ownProfile?.username || '').trim().toLowerCase();
          const parsedYuki = parseYukiReplyMarker(hydrated.content);
          const inlineMentionsMe = Boolean(
            ownName &&
            !parsedYuki &&
            typeof hydrated.content === 'string' &&
            new RegExp(`(?:^|[^A-Za-z0-9_])${ownName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`, 'i').test(hydrated.content.replace(/@/g, '')) &&
            typeof bridge.extractMentionTokens === 'function' &&
            bridge.extractMentionTokens(hydrated.content).some((t) => t.normalized === ownName)
          );
          const mentionsMe =
            (Array.isArray(hydrated.mentions) &&
              hydrated.mentions.some((m) => String(m?.mentioned_user_id || m?.user_id || '') === String(uid))) ||
            inlineMentionsMe;
          const repliesToMe =
            String(rec.reply_to?.authorUserId || rec.reply_to?.author_user_id || '') === String(uid);
          const shouldAlertUser = !state.active || !state.isNearBottom || document.hidden || !document.hasFocus();
          if (!state.active) {
            state.unreadCount = Math.min(99, state.unreadCount + 1);
            notifyUnread();
          } else if (!state.isNearBottom) {
            state.unseenWhileScrolledUp += 1;
            if (!state.firstUnreadMessageId) state.firstUnreadMessageId = rec.id;
          } else {
            scheduleMarkRead();
          }
          if (mentionsMe || repliesToMe) {
            if (shouldAlertUser && typeof bridge.onFeedChatMentionOrReply === 'function') {
              bridge.onFeedChatMentionOrReply(hydrated);
            }
            if (typeof bridge.notifyOsAlert === 'function') {
              const senderLabel = parsedYuki ? 'Yuki' : (hydrated.username || 'Community Member');
              const cleanBody = stripYukiReplyMarkerForPreview(hydrated.content || '');
              const plainBody = typeof bridge.formatPlainPreviewWithEmojis === 'function'
                ? bridge.formatPlainPreviewWithEmojis(cleanBody)
                : cleanBody;
              bridge.notifyOsAlert({
                id: `feed_msg_${rec.id}`,
                aliasIds: [`feed_msg_${rec.id}`],
                title: repliesToMe
                  ? `${senderLabel} replied to you in General`
                  : `${senderLabel} tagged you in General`,
                body: (plainBody || (hydrated.shared_reel ? `Shared a reel: ${hydrated.shared_reel.title || 'Anime Reel'}` : 'Tagged you in General Chat')).slice(0, 140),
                type: repliesToMe ? 'reply' : 'mention',
                targetScreen: 'feed',
                subtab: 'chat',
                messageId: rec.id,
                senderName: senderLabel,
                senderAvatar: hydrated.avatar_key || 'avatar_1'
              });
            }
          }
        }
      }

      if (state.active) {
        const shouldFollow = rec.user_id === uid || state.isNearBottom;
        renderMessagesListInPlace();
        if (shouldFollow) scrollToBottom(true);
      }
    } else if (evType === 'UPDATE' && rec?.id) {
      const idx = state.messages.findIndex((m) => m.id === rec.id);
      if (idx >= 0) {
        let nextSharedReel = rec.deleted_at ? null : state.messages[idx].shared_reel;
        if (!rec.deleted_at && (rec.message_type === 'reel' || rec.reel_id)) {
          nextSharedReel = await resolveReelReference(rec.reel_id, rec.shared_reel || state.messages[idx].shared_reel);
        } else if (!rec.deleted_at && rec.shared_reel !== undefined) {
          nextSharedReel = rec.shared_reel;
        }
        state.messages[idx] = {
          ...state.messages[idx],
          content: rec.deleted_at ? '' : rec.content,
          message_type: rec.deleted_at ? 'text' : (rec.message_type || state.messages[idx].message_type || 'text'),
          reel_id: rec.deleted_at ? null : (rec.reel_id !== undefined ? rec.reel_id : state.messages[idx].reel_id),
          shared_reel: nextSharedReel,
          mentions: rec.deleted_at ? [] : (Array.isArray(rec.mentions) ? rec.mentions : state.messages[idx].mentions),
          edited_at: rec.edited_at,
          deleted_at: rec.deleted_at,
          updated_at: rec.updated_at,
          reactions: rec.deleted_at ? [] : state.messages[idx].reactions
        };
        cacheReelFromMessage(state.messages[idx]);
        if (state.active) renderMessagesListInPlace();
      }
    } else if (evType === 'DELETE') {
      const delId = oldRec?.id || rec?.id;
      if (!delId) return;
      const before = state.messages.length;
      state.messages = state.messages.filter((m) => m.id !== delId);
      if (state.messages.length !== before && state.active) {
        renderMessagesListInPlace();
      }
    }
  }

  async function handleRealtimeReactionEvent(evType, rec, oldRec) {
    const msgId = rec?.message_id || oldRec?.message_id;
    if (!msgId) return;
    const idx = state.messages.findIndex((m) => m.id === msgId);
    if (idx < 0) return;

    try {
      const rows = await bridge.supabaseRequest(
        `/rest/v1/feed_chat_reactions?message_id=eq.${encodeURIComponent(msgId)}&select=emoji,user_id,created_at&order=created_at.asc`,
        'GET'
      );
      if (!Array.isArray(rows)) return;
      const uid = currentUserId();
      const map = new Map();
      for (const r of rows) {
        if (!map.has(r.emoji)) map.set(r.emoji, { emoji: r.emoji, count: 0, reacted: false });
        const entry = map.get(r.emoji);
        entry.count += 1;
        if (uid && r.user_id === uid) entry.reacted = true;
      }
      state.messages[idx] = { ...state.messages[idx], reactions: Array.from(map.values()) };
      if (state.active) renderMessagesListInPlace();
    } catch (_) {}
  }

  async function sendMessage({ text = '', sharedReel = null, replyTo = null, taggedUsers = [], retryTempId = null, isYukiAutoReply = false } = {}) {
    const uid = currentUserId();
    if (!uid) {
      bridge.showToast('Sign in to send messages in Feed Chat.', true);
      return false;
    }
    const cleanText = String(text || '').trim();
    if (!cleanText && !sharedReel) return false;
    if (cleanText.length > 2000) {
      bridge.showToast('Message cannot exceed 2000 characters.', true);
      return false;
    }

    const validTags = Array.isArray(taggedUsers)
      ? taggedUsers.filter((u) => u && u.id && u.id !== '__yuki__' && !u.isYuki)
      : [];
    if (!isYukiAutoReply && typeof bridge.validateContentMentions === 'function') {
      const check = bridge.validateContentMentions(cleanText, validTags.length);
      if (!check.ok) {
        bridge.showToast(check.error || `Maximum ${bridge.MAX_MENTIONS_PER_CONTENT || 5} tags allowed.`, true);
        return false;
      }
    }

    // Track custom emoji usage just like Live Chat
    if (cleanText && typeof bridge.extractEmojiIdsFromText === 'function') {
      const usedEmojiIds = bridge.extractEmojiIdsFromText(cleanText);
      if (usedEmojiIds.length > 0 && bridge.EmojiCacheManager?.recordUsage) {
        bridge.EmojiCacheManager.recordUsage(usedEmojiIds);
      }
    }

    const nonce = makeNonce();
    const tempId = retryTempId || `tmp-${nonce}`;
    const prof = await resolveProfile(uid);

    const optimisticMentions = validTags.map((u) => ({
      mentioned_user_id: u.id,
      mentioned_username: u.username
    }));

    const optimisticReelId = sharedReel && isValidUuid(sharedReel.id || sharedReel.reel_id)
      ? String(sharedReel.id || sharedReel.reel_id).trim()
      : null;

    const optimisticMsg = {
      id: tempId,
      user_id: uid,
      username: prof.username,
      avatar_key: prof.avatar_key,
      avatar_url: prof.avatar_url,
      avatar_frame: prof.avatar_frame,
      comment_decoration_id: prof.comment_decoration_id,
      content: cleanText,
      message_type: sharedReel ? 'reel' : 'text',
      reel_id: optimisticReelId,
      reply_to: replyTo || null,
      shared_reel: sharedReel || null,
      mentions: optimisticMentions,
      tagged_users_retry: validTags,
      client_nonce: nonce,
      edited_at: null,
      deleted_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      reactions: [],
      _pending: true,
      _failed: false
    };

    const existingTmpIdx = state.messages.findIndex((m) => m.id === tempId);
    if (existingTmpIdx >= 0) {
      state.messages[existingTmpIdx] = optimisticMsg;
    } else {
      state.messages.push(optimisticMsg);
    }

    if (state.active) {
      renderMessagesListInPlace();
      scrollToBottom(true);
    }

    try {
      const payload = buildLightweightReelSharePayload({
        content: cleanText,
        replyTo: replyTo || null,
        reel: sharedReel || null,
        clientNonce: nonce,
        taggedUserIds: validTags.map((u) => u.id)
      });

      let res;
      try {
        res = await bridge.supabaseRequest('/rest/v1/rpc/send_feed_chat_message', 'POST', payload);
      } catch (rpcErr) {
        const msgLower = String(rpcErr?.message || '').toLowerCase();
        const isSchemaMismatch =
          rpcErr?.code === 'PGRST202' ||
          msgLower.includes('p_reel_id') ||
          msgLower.includes('p_message_type') ||
          msgLower.includes('p_tagged_user_ids');
        if (isSchemaMismatch) {
          // Graceful backward compatibility if migration 20261207 has not been applied on remote yet
          const legacySharedReel = sharedReel
            ? {
                youtube_id: sharedReel.youtube_id,
                title: String(sharedReel.title || 'Anime Reel').slice(0, 200),
                channel_title: String(sharedReel.channel_title || 'Creator').slice(0, 120),
                thumbnail_url: sanitizeReelThumbUrl(sharedReel.thumbnail_url, sharedReel.youtube_id),
                category: sharedReel.category || sharedReel.content_type || 'anime_edit'
              }
            : null;
          const legacyBase = {
            p_content: cleanText,
            p_reply_to: replyTo || null,
            p_shared_reel: legacySharedReel,
            p_client_nonce: nonce
          };
          if (validTags.length > 0 && !msgLower.includes('p_tagged_user_ids')) {
            res = await bridge.supabaseRequest('/rest/v1/rpc/send_feed_chat_message', 'POST', {
              ...legacyBase,
              p_tagged_user_ids: validTags.map((u) => u.id)
            });
          } else {
            const fallbackPrefix = validTags.map((u) => `@${u.username}`).join(' ');
            res = await bridge.supabaseRequest('/rest/v1/rpc/send_feed_chat_message', 'POST', {
              ...legacyBase,
              p_content: [fallbackPrefix, cleanText].filter(Boolean).join(' ').slice(0, 2000)
            });
          }
        } else {
          throw rpcErr;
        }
      }
      let confirmedMessage = null;
      const confirmed = res?.message;
      if (confirmed?.id) {
        const idx = state.messages.findIndex((m) => m.id === tempId || m.id === confirmed.id);
        const normalized = {
          ...confirmed,
          message_type: confirmed.message_type || (confirmed.reel_id || confirmed.shared_reel ? 'reel' : 'text'),
          reel_id: confirmed.reel_id || null,
          avatar_key: normalizeAvatarKey(confirmed.avatar_key, confirmed.avatar_url, confirmed.avatar_frame),
          comment_decoration_id: normDecId(confirmed.comment_decoration_id ?? prof.comment_decoration_id),
          mentions: Array.isArray(confirmed.mentions) ? confirmed.mentions : optimisticMentions,
          client_nonce: nonce,
          _pending: false,
          _failed: false
        };
        cacheReelFromMessage(normalized);
        if (idx >= 0) state.messages[idx] = normalized;
        else state.messages.push(normalized);
        const seen = new Set();
        state.messages = state.messages.filter((m) => {
          if (seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        });
        confirmedMessage = normalized;
      }
      if (state.active) {
        renderMessagesListInPlace();
        scrollToBottom(true);
      }
      return confirmedMessage || true;
    } catch (err) {
      const idx = state.messages.findIndex((m) => m.id === tempId);
      if (idx >= 0) {
        state.messages[idx] = {
          ...state.messages[idx],
          _pending: false,
          _failed: true,
          _errorMsg: err?.message || 'Failed to send'
        };
      }
      if (state.active) renderMessagesListInPlace();
      bridge.showToast(err?.message || 'Unable to send message.', true);
      return false;
    }
  }

  async function saveEditedMessage(messageId, nextContent) {
    const clean = String(nextContent || '').trim();
    if (!clean || clean.length > 2000) {
      bridge.showToast('Message must be 1–2000 characters.', true);
      return;
    }
    if (typeof bridge.extractEmojiIdsFromText === 'function') {
      const usedEmojiIds = bridge.extractEmojiIdsFromText(clean);
      if (usedEmojiIds.length > 0 && bridge.EmojiCacheManager?.recordUsage) {
        bridge.EmojiCacheManager.recordUsage(usedEmojiIds);
      }
    }
    try {
      const res = await bridge.supabaseRequest('/rest/v1/rpc/edit_feed_chat_message', 'POST', {
        p_message_id: messageId,
        p_content: clean
      });
      const idx = state.messages.findIndex((m) => m.id === messageId);
      if (idx >= 0) {
        state.messages[idx] = {
          ...state.messages[idx],
          content: res?.content || clean,
          edited_at: res?.edited_at || new Date().toISOString()
        };
      }
      state.editingMessageId = null;
      state.editingDraft = '';
      renderMessagesListInPlace();
      bridge.showToast('Message updated.');
    } catch (err) {
      bridge.showToast(err?.message || 'Unable to edit message.', true);
    }
  }

  async function deleteMessage(messageId) {
    try {
      const res = await bridge.supabaseRequest('/rest/v1/rpc/delete_feed_chat_message', 'POST', {
        p_message_id: messageId
      });
      const idx = state.messages.findIndex((m) => m.id === messageId);
      if (idx >= 0) {
        state.messages[idx] = {
          ...state.messages[idx],
          content: '',
          shared_reel: null,
          mentions: [],
          reactions: [],
          deleted_at: res?.deleted_at || new Date().toISOString()
        };
      }
      renderMessagesListInPlace();
    } catch (err) {
      bridge.showToast(err?.message || 'Unable to delete message.', true);
    }
  }

  async function toggleReaction(messageId, emoji) {
    if (!currentUserId()) {
      bridge.showToast('Sign in to react.', true);
      return;
    }
    try {
      const res = await bridge.supabaseRequest('/rest/v1/rpc/toggle_feed_chat_reaction', 'POST', {
        p_message_id: messageId,
        p_emoji: emoji
      });
      if (Array.isArray(res?.reactions)) {
        const idx = state.messages.findIndex((m) => m.id === messageId);
        if (idx >= 0) {
          state.messages[idx] = { ...state.messages[idx], reactions: res.reactions };
          renderMessagesListInPlace();
        }
      }
    } catch (err) {
      bridge.showToast(err?.message || 'Unable to update reaction.', true);
    }
  }

  async function toggleBlockUser(targetUserId, username = 'this user') {
    try {
      const res = await bridge.supabaseRequest('/rest/v1/rpc/toggle_block_feed_user', 'POST', {
        p_target_user_id: targetUserId
      });
      await loadBlockedUsers();
      if (res?.blocked) {
        state.messages = state.messages.filter((m) => m.user_id !== targetUserId);
        bridge.showToast(`Blocked ${username}. Their messages are hidden.`);
      } else {
        bridge.showToast(`Unblocked ${username}.`);
        fetchMessagesPage(true);
      }
      render();
    } catch (err) {
      bridge.showToast(err?.message || 'Unable to update block list.', true);
    }
  }

  async function submitReport() {
    if (!state.reportTargetId || state.reportSubmitting) return;
    const reason = String(state.reportReason || '').trim();
    if (reason.length < 2) {
      bridge.showToast('Please enter a short reason for reporting.', true);
      return;
    }
    state.reportSubmitting = true;
    render();
    try {
      await bridge.supabaseRequest('/rest/v1/rpc/report_feed_chat_message', 'POST', {
        p_message_id: state.reportTargetId,
        p_reason: reason
      });
      state.reportTargetId = null;
      state.reportReason = '';
      bridge.showToast('Report submitted to community moderators.');
    } catch (err) {
      bridge.showToast(err?.message || 'Unable to submit report.', true);
    } finally {
      state.reportSubmitting = false;
      render();
    }
  }

  function scrollToBottom(smooth = true) {
    const scroller = containerEl?.querySelector('.au-chat-messages');
    if (!scroller) return;
    suppressAutoLoad(500);
    state.isNearBottom = true;
    state.unseenWhileScrolledUp = 0;
    state.firstUnreadMessageId = null;
    if (smooth) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
    } else {
      scroller.scrollTop = scroller.scrollHeight;
      requestAnimationFrame(() => {
        const s = containerEl?.querySelector('.au-chat-messages');
        if (s && state.active && state.isNearBottom) {
          suppressAutoLoad(350);
          s.scrollTop = s.scrollHeight;
        }
      });
    }
    updateJumpLatestPill();
  }

  function scrollToMessageById(messageId) {
    if (!messageId) return;
    const el = containerEl?.querySelector(`[data-msg-id="${CSS.escape(String(messageId))}"]`);
    if (!el) {
      bridge.showToast('Original message is further up in chat history.');
      return;
    }
    state.highlightMessageId = String(messageId);
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('au-chat-msg-highlight');
    setTimeout(() => {
      el.classList.remove('au-chat-msg-highlight');
      if (state.highlightMessageId === String(messageId)) state.highlightMessageId = null;
    }, 1600);
  }

  function updateJumpLatestPill() {
    const btn = containerEl?.querySelector('.au-chat-jump-btn');
    if (!btn) return;
    const show = !state.isNearBottom || state.unseenWhileScrolledUp > 0;
    btn.classList.toggle('visible', show);
    const badge = btn.querySelector('.au-chat-jump-count');
    if (badge) {
      badge.textContent = state.unseenWhileScrolledUp > 0 ? String(state.unseenWhileScrolledUp) : '';
      badge.style.display = state.unseenWhileScrolledUp > 0 ? 'inline-flex' : 'none';
    }
  }

  function syncConnectionPill() {
    const pill = containerEl?.querySelector('.au-chat-conn-pill');
    if (!pill) return;
    if (state.offline) {
      pill.className = 'au-chat-conn-pill is-offline';
      pill.textContent = 'Offline';
    } else if (state.wsStatus === 'connected') {
      pill.className = 'au-chat-conn-pill is-live';
      pill.textContent = 'Live';
    } else {
      pill.className = 'au-chat-conn-pill is-syncing';
      pill.textContent = 'Reconnecting...';
    }
  }

  // ---- @Mention Autocomplete Helpers ----
  function getLocalMentionMatches(query) {
    const q = String(query || '').trim().toLowerCase();
    const selfId = currentUserId() || '';
    const map = new Map();
    if (!q || 'yuki'.includes(q)) {
      map.set('__yuki__', {
        id: '__yuki__',
        username: 'yuki',
        avatar_key: 'yuki_bot',
        avatar_url: YUKI_DEFAULT_AVATAR,
        isYuki: true
      });
    }
    for (const m of state.messages || []) {
      if (m?.user_id && m.user_id !== selfId && m.username && !state.blockedSet.has(m.user_id)) {
        map.set(m.user_id, {
          id: m.user_id,
          username: m.username,
          avatar_key: normalizeAvatarKey(m.avatar_key, m.avatar_url, m.avatar_frame)
        });
      }
    }
    profileCache.forEach((p, uid) => {
      if (uid && uid !== selfId && p?.username && !state.blockedSet.has(uid) && !map.has(uid)) {
        map.set(uid, {
          id: uid,
          username: p.username,
          avatar_key: p.avatar_key || 'avatar_1'
        });
      }
    });
    const yukiOpt = map.get('__yuki__') || null;
    map.delete('__yuki__');
    const rest = Array.from(map.values())
      .filter((u) => !q || u.username.toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = q && a.username.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = q && b.username.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.username.localeCompare(b.username);
      });
    return (yukiOpt ? [yukiOpt, ...rest] : rest).slice(0, 8);
  }

  function syncComposerMetaVisibility() {
    const metaEl = containerEl?.querySelector('#au-feed-composer-meta');
    if (!metaEl) return;
    const mentionCheck = typeof bridge.validateContentMentions === 'function'
      ? bridge.validateContentMentions(state.draft, state.taggedUsers.length)
      : { ok: true, totalMentions: state.taggedUsers.length };
    const show = Boolean(state.mentionState.active || state.taggedUsers.length > 0 || !mentionCheck.ok);
    metaEl.classList.toggle('is-active', show);
  }

  function renderMentionDropdownInPlace() {
    const box = containerEl?.querySelector('#au-feed-mention-dropdown');
    syncComposerMetaVisibility();
    if (!box) return;
    const users = state.mentionState.users || [];
    if (!state.mentionState.active || users.length === 0) {
      box.classList.remove('open');
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    const selIdx = Math.max(0, Math.min(users.length - 1, state.mentionState.selectedIdx));
    state.mentionState.selectedIdx = selIdx;
    box.classList.add('open');
    box.style.display = 'flex';
    box.innerHTML = users
      .map(
        (u, idx) => `
          <button
            type="button"
            class="m-opt ${u.isYuki ? 'is-yuki' : ''} ${idx === selIdx ? 'is-selected' : ''}"
            data-feed-pick-mention-id="${esc(u.id)}"
            data-feed-pick-mention-name="${esc(u.username)}"
            data-feed-pick-mention-avatar="${esc(u.avatar_key || 'avatar_1')}"
          >
            ${u.isYuki
              ? buildYukiAvatarImgHtml(u.avatar_url || YUKI_DEFAULT_AVATAR, 'width:28px;height:28px;')
              : bridge.renderAvatarCircle(normalizeAvatarKey(u.avatar_key, u.avatar_url, u.avatar_frame), u.username, 28, u.avatar_url || '')}
            <span class="m-name">${u.isYuki ? 'Yuki (@yuki)' : esc(u.username)}</span>
            <span class="m-tag-hint">${u.isYuki ? 'Ask AI' : '@Tag'}</span>
          </button>
        `
      )
      .join('');
    box.querySelectorAll('[data-feed-pick-mention-id]').forEach((btn) => {
      const pick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pickId = btn.getAttribute('data-feed-pick-mention-id');
        applySelectedMention({
          id: pickId,
          username: btn.getAttribute('data-feed-pick-mention-name'),
          avatar_key: btn.getAttribute('data-feed-pick-mention-avatar') || 'avatar_1',
          isYuki: pickId === '__yuki__'
        });
      };
      btn.onpointerdown = pick;
      btn.onmousedown = (e) => e.preventDefault();
    });
  }

  function renderComposerMetaStripsInPlace() {
    const counterEl = containerEl?.querySelector('#au-feed-mention-counter');
    const maxTags = bridge.MAX_MENTIONS_PER_CONTENT || 5;
    if (counterEl && typeof bridge.validateContentMentions === 'function') {
      const v = bridge.validateContentMentions(state.draft, state.taggedUsers.length);
      counterEl.textContent = `${v.totalMentions}/${maxTags} tagged`;
      counterEl.classList.toggle('over-limit', !v.ok);
    }

    const tagsSlot = containerEl?.querySelector('#au-feed-tag-chips-slot');
    if (tagsSlot) {
      tagsSlot.innerHTML = renderTagChipsHtml();
      bindTagChipRemoveButtons();
    }

    const emojiPrevSlot = containerEl?.querySelector('#au-feed-composer-emoji-preview-slot');
    if (emojiPrevSlot && typeof bridge.renderComposerEmojiPreviewHtml === 'function') {
      emojiPrevSlot.innerHTML = bridge.renderComposerEmojiPreviewHtml(state.draft);
      hydrateEmojis();
    }
    syncComposerMetaVisibility();
  }

  function applySelectedMention(userObj) {
    if (!userObj?.id || !userObj?.username) return;
    const inp = containerEl?.querySelector('#au-feed-chat-input');
    const raw = inp ? inp.value : state.draft;
    const start = state.mentionState.start;
    const end = state.mentionState.end;

    if (userObj.id === '__yuki__' || userObj.isYuki) {
      let nextText = raw;
      let nextCursor = raw.length;
      if (start >= 0 && end >= start) {
        const before = raw.slice(0, start);
        const after = raw.slice(end).replace(/^\s+/, '');
        const token = '@yuki ';
        nextText = `${before}${token}${after}`;
        nextCursor = before.length + token.length;
      } else {
        const pad = raw && !/\s$/.test(raw) ? ' ' : '';
        nextText = `${raw}${pad}@yuki `;
        nextCursor = nextText.length;
      }
      state.draft = nextText;
      if (inp) inp.value = nextText;
      state.mentionState = { active: false, query: '', start: -1, end: -1, users: [], selectedIdx: 0 };
      renderMentionDropdownInPlace();
      renderComposerMetaStripsInPlace();
      if (inp) {
        autoResizeComposer(inp);
        focusInputNoScroll(inp, nextCursor, nextCursor);
      }
      return;
    }

    let nextText = raw;
    let nextCursor = raw.length;
    if (start >= 0 && end >= start && typeof bridge.stripMentionTrigger === 'function') {
      const stripped = bridge.stripMentionTrigger(raw, start, end);
      nextText = stripped.text;
      nextCursor = stripped.cursor;
    }
    state.draft = nextText;
    if (inp) inp.value = nextText;

    const maxTags = bridge.MAX_MENTIONS_PER_CONTENT || 5;
    const check = typeof bridge.validateContentMentions === 'function'
      ? bridge.validateContentMentions(nextText, state.taggedUsers.length)
      : { totalMentions: state.taggedUsers.length };
    if (check.totalMentions < maxTags && !state.taggedUsers.some((t) => t.id === userObj.id)) {
      state.taggedUsers = [...state.taggedUsers, userObj];
    } else if (check.totalMentions >= maxTags) {
      bridge.showToast(`Maximum ${maxTags} tagged users per message.`, true);
    }

    state.mentionState = { active: false, query: '', start: -1, end: -1, users: [], selectedIdx: 0 };
    renderMentionDropdownInPlace();
    renderComposerMetaStripsInPlace();
    if (inp) {
      autoResizeComposer(inp);
      focusInputNoScroll(inp, nextCursor, nextCursor);
    }
  }

  function checkComposerMentionQuery(inputEl) {
    if (!inputEl || !currentUserId() || typeof bridge.detectActiveMentionQuery !== 'function') return;
    const active = bridge.detectActiveMentionQuery(inputEl.value, inputEl.selectionStart ?? inputEl.value.length);
    if (!active) {
      state.mentionState = { active: false, query: '', start: -1, end: -1, users: [], selectedIdx: 0 };
      renderMentionDropdownInPlace();
      return;
    }
    const localMatches = getLocalMentionMatches(active.query);
    state.mentionState = {
      active: true,
      query: active.query,
      start: active.start,
      end: active.end,
      users: localMatches,
      selectedIdx: 0
    };
    renderMentionDropdownInPlace();

    if (typeof bridge.searchMentionableUsers === 'function') {
      clearTimeout(mentionSearchTimer);
      const seq = ++mentionSearchSeq;
      mentionSearchTimer = setTimeout(async () => {
        try {
          const remoteRows = await bridge.searchMentionableUsers(active.query, 10);
          if (seq !== mentionSearchSeq || !state.mentionState.active) return;
          const selfId = currentUserId();
          const merged = new Map();
          const qLower = String(active.query || '').trim().toLowerCase();
          if (!qLower || 'yuki'.includes(qLower)) {
            merged.set('__yuki__', {
              id: '__yuki__',
              username: 'yuki',
              avatar_key: 'yuki_bot',
              avatar_url: YUKI_DEFAULT_AVATAR,
              isYuki: true
            });
          }
          for (const u of [...(remoteRows || []), ...localMatches]) {
            const uid = u.id || u.user_id;
            if (uid && uid !== selfId && !state.blockedSet.has(uid) && !merged.has(uid)) {
              merged.set(uid, {
                id: uid,
                username: u.username,
                avatar_key: u.isYuki ? 'yuki_bot' : normalizeAvatarKey(u.avatar_key, u.avatar_url, u.avatar_frame),
                avatar_url: u.avatar_url || '',
                isYuki: Boolean(u.isYuki || uid === '__yuki__')
              });
            }
          }
          state.mentionState.users = Array.from(merged.values()).slice(0, 10);
          renderMentionDropdownInPlace();
        } catch (_) {}
      }, 90);
    }
  }

  function isMobileLikeViewport() {
    return (window.innerWidth || 0) <= 768 || Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  }

  function insertTextAtCursor(insertion) {
    const inp = containerEl?.querySelector('#au-feed-chat-input');
    const cur = inp ? inp.value : state.draft;
    const isFocused = Boolean(inp && document.activeElement === inp);
    const fallbackPos = typeof lastChatCaret === 'number'
      ? Math.min(Math.max(0, lastChatCaret), cur.length)
      : cur.length;
    const start = isFocused && typeof inp.selectionStart === 'number' ? inp.selectionStart : fallbackPos;
    const end = isFocused && typeof inp.selectionEnd === 'number' ? inp.selectionEnd : start;
    const next = `${cur.slice(0, start)}${insertion}${cur.slice(end)}`;
    state.draft = next;
    const pos = start + insertion.length;
    lastChatCaret = pos;
    if (inp) {
      inp.value = next;
      autoResizeComposer(inp);
      if (!(state.emojiPickerOpen && isMobileLikeViewport())) {
        focusInputNoScroll(inp, pos, pos);
      }
    }
    renderComposerMetaStripsInPlace();
  }

  function renderTagChipsHtml() {
    if (!state.taggedUsers.length) return '';
    return `
      <div class="tag-chips-row au-chat-tag-chips">
        ${state.taggedUsers
          .map(
            (u, idx) => `
              <span class="tag-chip">
                <span>Tagged: ${esc(u.username)}</span>
                <button type="button" class="tag-chip-remove" data-feed-remove-tag="${idx}" aria-label="Remove tag">×</button>
              </span>
            `
          )
          .join('')}
      </div>
    `;
  }

  function classifyCustomEmojis(allCustom) {
    const groupsMap = new Map();
    for (const em of allCustom || []) {
      if (!em || !em.id) continue;
      const rawPath = String(em.storage_path || '').trim();
      const parts = rawPath.split('/').map((s) => s.trim()).filter(Boolean);
      let folderRaw = '';
      if (parts.length >= 2) {
        const parent = parts[parts.length - 2];
        if (parent && !['emoji', 'emojis', 'community_emojis', 'community-emojis'].includes(parent.toLowerCase())) {
          folderRaw = parent;
        }
      }
      const key = folderRaw ? folderRaw.toLowerCase() : '__general__';
      let label = 'Custom Emojis';
      if (folderRaw) {
        try { label = decodeURIComponent(folderRaw); } catch (_) { label = folderRaw; }
        label = label.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
        label = label ? label.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 24) : 'Custom Set';
      }
      if (!groupsMap.has(key)) {
        groupsMap.set(key, { key, label, items: [], repId: em.id });
      }
      groupsMap.get(key).items.push(em);
    }
    const list = Array.from(groupsMap.values());
    list.sort((a, b) => {
      if (a.key === '__general__') return 1;
      if (b.key === '__general__') return -1;
      return a.label.localeCompare(b.label);
    });
    return list;
  }

  function renderEmojiTrayHtml() {
    if (!state.emojiPickerOpen) return '';
    const mgr = bridge.EmojiCacheManager;
    const allCustom = mgr && typeof mgr.getAllEmojis === 'function' ? mgr.getAllEmojis() : [];
    const topCustom = mgr && typeof mgr.getTopEmojis === 'function' ? mgr.getTopEmojis(8) : [];
    const groups = classifyCustomEmojis(allCustom);
    const activeKey = state.activeEmojiGroupKey === '__standard__'
      ? '__standard__'
      : (state.activeEmojiGroupKey && groups.some((g) => g.key === state.activeEmojiGroupKey)
        ? state.activeEmojiGroupKey
        : '__standard__');

    return `
      <div class="au-chat-emoji-tray" role="dialog" aria-label="Emoji picker">
        <div class="au-chat-emoji-tray-head">
          <span class="au-chat-emoji-title">Emojis</span>
          <span class="au-chat-emoji-hint">Tap to insert</span>
          <button type="button" class="au-chat-emoji-close" data-chat-action="toggle-emoji" aria-label="Close emoji picker">&times;</button>
        </div>

        <div class="au-chat-emoji-fixed-group">
          <span class="au-chat-emoji-label">Emoji Sets</span>
          <div class="au-chat-char-strip" id="au-chat-char-strip" role="tablist" aria-label="Emoji sets">
            <button type="button" class="au-chat-char-chip is-std ${activeKey === '__standard__' ? 'active' : ''}" data-emoji-group-jump="__standard__" data-emoji-sec-idx="std" title="Standard Emojis" aria-label="Jump to Standard Emojis">😀</button>
            ${groups.map((g, idx) => `
              <button type="button" class="au-chat-char-chip ${activeKey === g.key ? 'active' : ''}" data-emoji-group-jump="${esc(g.key)}" data-emoji-sec-idx="${idx}" title="${esc(g.label)}" aria-label="Jump to ${esc(g.label)}">
                ${bridge.renderCustomEmojiSlotHtml(g.repId, { lazy: false, sizeClass: 'size-chip' })}
              </button>
            `).join('')}
          </div>
        </div>

        <div class="au-chat-emoji-sections" id="au-chat-emoji-sections">
          <section class="au-chat-emoji-section ${activeKey === '__standard__' ? 'is-focused' : ''}" data-emoji-section="__standard__" id="au-chat-emoji-sec-std">
            <div class="au-chat-emoji-section-head">
              <span class="au-chat-emoji-label">Standard Emojis</span>
            </div>
            <div class="au-chat-std-grid" role="list" aria-label="Standard emojis">
              ${STANDARD_EMOJIS.map((em) => `<button type="button" class="au-chat-std-btn" data-insert-emoji="${esc(em)}" aria-label="${esc(em)}">${esc(em)}</button>`).join('')}
            </div>
          </section>
          ${allCustom.length === 0
            ? `<div class="au-chat-emoji-empty">Loading custom emojis…</div>`
            : `
              ${topCustom.length > 0 ? `
                <section class="au-chat-emoji-section" data-emoji-section="__top__">
                  <div class="au-chat-emoji-section-head">
                    <span class="au-chat-emoji-label">Frequent</span>
                  </div>
                  <div class="au-chat-custom-emoji-grid">
                    ${topCustom.map((em) => `
                      <button type="button" class="au-chat-custom-tile" data-insert-custom-emoji="${esc(em.id)}" title=":${esc(em.id)}:">
                        ${bridge.renderCustomEmojiSlotHtml(em.id, { lazy: false, sizeClass: 'size-pk' })}
                      </button>
                    `).join('')}
                  </div>
                </section>
              ` : ''}
              ${groups.map((g, idx) => `
                <section class="au-chat-emoji-section ${activeKey === g.key ? 'is-focused' : ''}" data-emoji-section="${esc(g.key)}" id="au-chat-emoji-sec-${idx}">
                  <div class="au-chat-emoji-section-head">
                    <span class="au-chat-emoji-label">${esc(g.label)}</span>
                  </div>
                  <div class="au-chat-custom-emoji-grid">
                    ${g.items.map((em) => `
                      <button type="button" class="au-chat-custom-tile" data-insert-custom-emoji="${esc(em.id)}" title=":${esc(em.id)}:">
                        ${bridge.renderCustomEmojiSlotHtml(em.id, { lazy: true, sizeClass: 'size-pk' })}
                      </button>
                    `).join('')}
                  </div>
                </section>
              `).join('')}
            `
          }
        </div>
      </div>
    `;
  }

  function renderSharedReelCardHtml(reel) {
    if (!reel || typeof reel !== 'object') return '';
    const ytId = String(reel.youtube_id || '').trim();
    const valid = !reel.unavailable && isValidYouTubeId(ytId);
    if (!valid) {
      return `
        <div class="au-chat-reel-card is-unavailable" data-reel-unavailable="1">
          <div class="au-chat-reel-unavail-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="4"/><line x1="2" y1="2" x2="22" y2="22"/></svg>
          </div>
          <div class="au-chat-reel-unavail-meta">
            <div class="au-chat-reel-title">Reel unavailable</div>
            <div class="au-chat-reel-source">This reel is no longer available.</div>
          </div>
        </div>
      `;
    }
    const thumb = sanitizeReelThumbUrl(reel.thumbnail_url, ytId);
    const contentType = reel.content_type || reel.category || 'anime_edit';
    const isVert = reel.is_vertical === false ? '0' : '1';
    const reelUuid = String(reel.id || reel.reel_id || '').trim();
    return `
      <button type="button" class="au-chat-reel-card" data-open-reel="${esc(ytId)}"
        data-reel-id="${esc(reelUuid)}"
        data-reel-title="${esc(reel.title || 'Anime Reel')}"
        data-reel-channel="${esc(reel.channel_title || 'Creator')}"
        data-reel-channel-id="${esc(reel.channel_id || '')}"
        data-reel-thumb="${esc(thumb)}"
        data-reel-cat="${esc(contentType)}"
        data-reel-vertical="${isVert}"
        data-reel-source="${esc(reel.source || 'youtube')}"
        aria-label="Watch reel: ${esc(reel.title || 'Anime Reel')}">
        <img class="au-chat-reel-thumb" src="${esc(thumb)}" alt="" loading="lazy"
          onerror="this.closest('.au-chat-reel-card')?.classList.add('thumb-fallback'); this.style.display='none';" />
        <div class="au-chat-reel-scrim" aria-hidden="true"></div>
        <span class="au-chat-reel-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor"><polygon points="8 5 19 12 8 19 8 5"/></svg>
          Reel
        </span>
        <span class="au-chat-reel-play-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>
        </span>
        <div class="au-chat-reel-overlay-meta">
          <div class="au-chat-reel-title">${esc(reel.title || 'Anime Reel')}</div>
          <div class="au-chat-reel-creator">${esc(reel.channel_title || 'Creator')}</div>
        </div>
      </button>
    `;
  }

  function sanitizeAnimeField(v, max = 90) {
    return String(v ?? '').replace(/[|\[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function encodeAnimeCardMarker(anime) {
    if (!anime) return '';
    const id = Number(anime.animeId || anime.id || 0);
    if (!Number.isFinite(id) || id <= 0) return '';
    const title = sanitizeAnimeField(anime.title || anime.titleEnglish || anime.titleRomaji || 'Anime', 90);
    const fmt = sanitizeAnimeField(anime.format || '', 24);
    const eps = anime.totalEpisodes || anime.episodes ? String(Number(anime.totalEpisodes || anime.episodes)) : '';
    const score = anime.score ? String(anime.score).slice(0, 6) : '';
    const rawCover = String(anime.coverImage || anime.cover || '').trim();
    const cover = /^https:\/\//i.test(rawCover) ? rawCover : '';
    return `[anime_card:${id}|${title}|${fmt}|${eps}|${score}|${cover}]`;
  }

  function parseAnimeCardMarker(rawText) {
    const s = String(rawText || '').trim();
    const m = s.match(/^\[anime_card:(\d+)\|([^|\]]*)\|([^|\]]*)\|([^|\]]*)\|([^|\]]*)\|([^\]]*)\]$/i);
    if (!m) return null;
    const id = Number(m[1]);
    if (!Number.isFinite(id) || id <= 0) return null;
    const cover = /^https:\/\//i.test(m[6].trim()) ? m[6].trim() : '';
    return {
      id,
      animeId: id,
      title: m[2].trim() || 'Anime',
      format: m[3].trim(),
      episodes: m[4].trim(),
      score: m[5].trim(),
      coverImage: cover
    };
  }

  function renderSharedAnimeCardHtml(ac) {
    if (!ac || !ac.id) return '';
    const metaParts = [
      ac.format ? esc(String(ac.format).replace(/_/g, ' ')) : '',
      ac.episodes ? `${esc(ac.episodes)} ep` : '',
      ac.score ? `★ ${esc(ac.score)}` : ''
    ].filter(Boolean).join(' · ');
    return `
      <button type="button" class="au-chat-anime-card" data-chat-open-anime="${ac.id}" aria-label="Open anime: ${esc(ac.title)}">
        ${ac.coverImage ? `<img class="au-chat-anime-cover" src="${esc(ac.coverImage)}" alt="" loading="lazy" />` : `<div class="au-chat-anime-cover is-empty">★</div>`}
        <div class="au-chat-anime-meta">
          <span class="au-chat-anime-kicker">Anime</span>
          <span class="au-chat-anime-title">${esc(ac.title)}</span>
          ${metaParts ? `<span class="au-chat-anime-sub">${metaParts}</span>` : ''}
        </div>
        <span class="au-chat-anime-open">Open</span>
      </button>
    `;
  }

  function renderReplyQuoteForMessage(m, viewerId, standalone = false) {
    if (!m?.reply_to || m.deleted_at) return '';
    const rt = m.reply_to;
    const normalizedReply = {
      messageId: rt.messageId || rt.message_id || '',
      authorUserId: rt.authorUserId || rt.author_user_id || null,
      senderName: rt.senderName || rt.sender_name || 'Member',
      previewText: rt.previewText || rt.preview_text || (rt.hasReel ? 'Shared a reel' : 'Message'),
      stickerCode:
        rt.stickerCode ||
        rt.sticker_code ||
        (typeof bridge.extractFirstStickerCode === 'function' ? bridge.extractFirstStickerCode(rt.previewText || '') : null),
      decorationId: resolveEffectiveDecorationId(rt.authorUserId || rt.author_user_id, rt.decorationId || rt.decoration_id)
    };
    if (typeof bridge.renderCompactReplyQuoteHtml === 'function') {
      return bridge.renderCompactReplyQuoteHtml(normalizedReply, viewerId, standalone);
    }
    return `
      <button type="button" class="au-chat-reply-quote" data-jump-msg="${esc(normalizedReply.messageId)}">
        <span class="au-chat-reply-author">${esc(normalizedReply.senderName)}</span>
        <span class="au-chat-reply-text">${esc(normalizedReply.previewText)}</span>
      </button>
    `;
  }

  function renderMessagesInnerHtml() {
    const uid = currentUserId();
    if (!uid) {
      return `
        <div class="au-chat-empty-state">
          <div class="au-chat-empty-icon">💬</div>
          <h3>Join Feed Chat</h3>
          <p>Sign in to chat in real time with the Anime Universe community and share reels.</p>
        </div>
      `;
    }
    if (state.loadingInitial && state.messages.length === 0) {
      return `
        <div class="au-chat-empty-state">
          <div class="au-reel-spinner"></div>
          <p>Connecting to Feed Chat...</p>
        </div>
      `;
    }
    if (state.error && state.messages.length === 0) {
      return `
        <div class="au-chat-empty-state">
          <div class="au-chat-empty-icon">⚠️</div>
          <h3>Unable to load chat</h3>
          <p>${esc(state.error)}</p>
          <button type="button" class="au-feed-btn-primary" data-chat-action="retry-load">Retry</button>
        </div>
      `;
    }
    if (state.messages.length === 0) {
      return `
        <div class="au-chat-empty-state">
          <div class="au-chat-empty-icon">✨</div>
          <h3>Welcome to Feed Chat</h3>
          <p>Say hello to the Anime Universe community or share your favorite anime Reel!</p>
        </div>
      `;
    }

    let html = '';
    if (state.loadingOlder) {
      html += `<div class="au-chat-load-older"><span class="au-reel-mini-spin"></span> Loading earlier messages...</div>`;
    } else if (state.hasMore) {
      html += `<div class="au-chat-load-older"><button type="button" class="au-chat-older-btn" data-chat-action="load-older">Load older messages</button></div>`;
    } else {
      html += `<div class="au-chat-start-marker">Beginning of Feed Chat</div>`;
    }

    let prevDay = '';
    let prevAuthor = '';
    let prevTs = 0;
    const displayMode = typeof bridge.getCommentDecorationDisplayMode === 'function'
      ? bridge.getCommentDecorationDisplayMode()
      : 'FULL';

    for (const m of state.messages) {
      if (!m) continue;
      const dKey = dayKey(m.created_at);
      if (dKey && dKey !== prevDay) {
        html += `<div class="au-chat-day-sep"><span>${esc(formatDayLabel(m.created_at))}</span></div>`;
        prevDay = dKey;
        prevAuthor = '';
      }

      if (state.firstUnreadMessageId && m.id === state.firstUnreadMessageId) {
        html += `<div class="au-chat-unread-sep"><span>New messages</span></div>`;
      }

      const ts = new Date(m.created_at).getTime() || 0;
      const isDeleted = Boolean(m.deleted_at);
      const isEditing = state.editingMessageId === m.id;
      const resolvedReel = resolveMessageReelView(m);
      const hasReelCard = Boolean(resolvedReel);
      const yukiReply = !isDeleted && !isEditing && !hasReelCard ? parseYukiReplyMarker(m.content) : null;
      const isOwn = Boolean(uid && m.user_id === uid && !yukiReply);
      const effectiveGroupAuthor = yukiReply ? '__yuki__' : m.user_id;
      const isGrouped = prevAuthor === effectiveGroupAuthor && Math.abs(ts - prevTs) < 5 * 60 * 1000;
      prevAuthor = effectiveGroupAuthor;
      prevTs = ts;

      const isHighlighted = state.highlightMessageId && String(m.id) === String(state.highlightMessageId);
      const reactions = Array.isArray(m.reactions) ? m.reactions : [];

      const cached = profileCache.get(m.user_id);
      const ownProf = isOwn ? bridge.getProfile() : null;
      const effectiveAvatarKey = isOwn
        ? normalizeAvatarKey(
            ownProf?.avatarKey || cached?.avatar_key || m.avatar_key,
            ownProf && ownProf.avatarUrl !== undefined ? ownProf.avatarUrl : (cached?.avatar_url ?? m.avatar_url),
            ownProf?.avatarFrame !== undefined ? ownProf.avatarFrame : (cached?.avatar_frame ?? m.avatar_frame)
          )
        : normalizeAvatarKey(
            cached?.avatar_key || m.avatar_key,
            cached && cached.avatar_url !== undefined ? cached.avatar_url : m.avatar_url,
            cached && cached.avatar_frame !== undefined ? cached.avatar_frame : m.avatar_frame
          );
      const effectiveAvatarUrl = isOwn
        ? (ownProf && ownProf.avatarUrl !== undefined
            ? (ownProf.avatarUrl || '')
            : (cached && cached.avatar_url !== undefined ? (cached.avatar_url || '') : (m.avatar_url || '')))
        : (cached && cached.avatar_url !== undefined ? (cached.avatar_url || '') : (m.avatar_url || ''));
      const effectiveUsername = yukiReply
        ? 'Yuki'
        : isOwn
        ? (ownProf?.username || cached?.username || m.username || 'You')
        : (cached?.username || m.username || 'Member');

      const decId = yukiReply ? null : resolveEffectiveDecorationId(m.user_id, m.comment_decoration_id);
      const activePalette =
        !isDeleted && !yukiReply && displayMode !== 'CLASSIC' && decId && typeof bridge.deriveCommentDecorationCloudPalette === 'function'
          ? bridge.deriveCommentDecorationCloudPalette(decId)
          : null;

      // Render framed avatar on BOTH own & other ungrouped messages (Live Chat parity)
      const canDmAuthor = Boolean(onMessageUser && !isOwn && !yukiReply && m.user_id && !isDeleted);
      const avatarHtml = isGrouped
        ? `<div class="au-chat-avatar-spacer"></div>`
        : yukiReply
          ? `<div class="au-chat-avatar-col">${buildYukiAvatarImgHtml(yukiReply.expr)}</div>`
          : canDmAuthor
            ? `<button type="button" class="au-chat-avatar-col au-chat-user-trigger" data-open-menu="${esc(m.id)}" title="Message or interact with ${esc(effectiveUsername)}" aria-label="Options for ${esc(effectiveUsername)}">${bridge.renderAvatarCircle(effectiveAvatarKey, effectiveUsername, 32, effectiveAvatarUrl)}</button>`
            : `<div class="au-chat-avatar-col">${bridge.renderAvatarCircle(effectiveAvatarKey, effectiveUsername, 32, effectiveAvatarUrl)}</div>`;

      const sharedAnime = !isDeleted && !isEditing && !hasReelCard && !yukiReply ? parseAnimeCardMarker(m.content) : null;

      const soloEid =
        !isDeleted && !isEditing && !hasReelCard && !sharedAnime && !yukiReply && typeof bridge.extractSoloEmojiId === 'function'
          ? bridge.extractSoloEmojiId(m.content)
          : null;
      const isUnicodeSolo =
        !isDeleted && !isEditing && !hasReelCard && !sharedAnime && !yukiReply && !soloEid && typeof bridge.isSoloUnicodeEmoji === 'function'
          ? bridge.isSoloUnicodeEmoji(m.content)
          : false;
      const isSoloSticker = Boolean(soloEid || isUnicodeSolo);

      const statusMetaHtml = `
        <div class="au-chat-meta-row">
          ${m.edited_at && !isDeleted ? `<span class="au-chat-edited-tag">edited</span>` : ''}
          <span class="au-chat-time">${esc(formatClockTime(m.created_at))}</span>
          ${m._pending ? `<span class="au-chat-sending-tag">Sending…</span>` : ''}
          ${m._failed ? `<button type="button" class="au-chat-retry-tag" data-retry-msg="${esc(m.id)}">Failed · Retry</button>` : ''}
        </div>
      `;

      const mentionsRowHtml =
        !isDeleted && !yukiReply && Array.isArray(m.mentions) && m.mentions.length > 0 && typeof bridge.renderMentionsDisplayHtml === 'function'
          ? bridge.renderMentionsDisplayHtml(m.mentions)
          : '';

      const quickHoverActions = !isDeleted && !m._pending && !m._failed && !isEditing
        ? `
          <div class="au-chat-msg-tools" aria-label="Message actions">
            <button type="button" class="au-chat-tool-btn" data-quick-reply="${esc(m.id)}" title="Reply">↩</button>
            <button type="button" class="au-chat-tool-btn" data-open-menu="${esc(m.id)}" title="More options">⋯</button>
          </div>
        `
        : '';

      const reactionsHtml = !isDeleted && reactions.length > 0
        ? `
          <div class="au-chat-reactions-row">
            ${reactions.map((rx) => `
              <button type="button" class="au-chat-reaction-pill ${rx.reacted ? 'active' : ''}" data-react-msg="${esc(m.id)}" data-react-emoji="${esc(rx.emoji)}">
                <span>${esc(rx.emoji)}</span>
                <span class="tabular-num">${rx.count}</span>
              </button>
            `).join('')}
          </div>
        `
        : '';

      const isReelOnly = Boolean(!isDeleted && !isEditing && hasReelCard && !String(m.content || '').trim());

      let bubbleBlockHtml = '';
      if (isDeleted) {
        bubbleBlockHtml = `
          <div class="au-chat-bubble ${isOwn ? 'is-own' : 'is-other'} is-deleted" data-msg-bubble="${esc(m.id)}">
            <div class="au-chat-deleted-text">Message deleted</div>
            ${statusMetaHtml}
          </div>
        `;
      } else if (isEditing) {
        bubbleBlockHtml = `
          <div class="au-chat-bubble ${isOwn ? 'is-own' : 'is-other'}" data-msg-bubble="${esc(m.id)}">
            <div class="au-chat-edit-box">
              <textarea class="au-chat-edit-input" data-edit-input="${esc(m.id)}" rows="2" maxlength="2000">${esc(state.editingDraft)}</textarea>
              <div class="au-chat-edit-actions">
                <button type="button" class="au-feed-btn-secondary au-btn-xs" data-chat-action="cancel-edit">Cancel</button>
                <button type="button" class="au-feed-btn-primary au-btn-xs" data-chat-action="save-edit" data-msg-target="${esc(m.id)}">Save</button>
              </div>
            </div>
          </div>
        `;
      } else if (isReelOnly) {
        bubbleBlockHtml = `
          <div class="au-chat-reel-only-wrap ${isOwn ? 'is-own' : ''}" data-msg-bubble="${esc(m.id)}">
            ${renderReplyQuoteForMessage(m, uid, true)}
            ${renderSharedReelCardHtml(resolvedReel)}
            ${statusMetaHtml}
          </div>
        `;
      } else if (sharedAnime) {
        bubbleBlockHtml = `
          <div class="au-chat-reel-only-wrap ${isOwn ? 'is-own' : ''}" data-msg-bubble="${esc(m.id)}">
            ${renderReplyQuoteForMessage(m, uid, true)}
            ${renderSharedAnimeCardHtml(sharedAnime)}
            ${statusMetaHtml}
          </div>
        `;
      } else if (soloEid) {
        bubbleBlockHtml = `
          <div class="au-chat-solo-wrap ${isOwn ? 'is-own' : ''}" data-msg-bubble="${esc(m.id)}">
            ${renderReplyQuoteForMessage(m, uid, true)}
            <div class="c-solo-emoji">${bridge.renderCustomEmojiSlotHtml(soloEid, { lazy: false, sizeClass: 'size-solo' })}</div>
            ${statusMetaHtml}
          </div>
        `;
      } else if (isUnicodeSolo) {
        bubbleBlockHtml = `
          <div class="au-chat-solo-wrap ${isOwn ? 'is-own' : ''}" data-msg-bubble="${esc(m.id)}">
            ${renderReplyQuoteForMessage(m, uid, true)}
            <div class="c-solo-unicode-emoji">${esc(String(m.content || '').trim())}</div>
            ${statusMetaHtml}
          </div>
        `;
      } else if (yukiReply) {
        const renderedYukiContent = typeof bridge.renderMentionHighlightedHtml === 'function'
          ? bridge.renderMentionHighlightedHtml(yukiReply.text)
          : esc(yukiReply.text);
        bubbleBlockHtml = `
          <div class="au-chat-bubble is-other is-yuki-reply" data-msg-bubble="${esc(m.id)}">
            ${renderReplyQuoteForMessage(m, uid, false)}
            <div class="au-chat-text c-bubble-body-text">${renderedYukiContent}</div>
            ${statusMetaHtml}
          </div>
        `;
      } else {
        const renderedContent = m.content
          ? (typeof bridge.renderMentionHighlightedHtml === 'function'
              ? bridge.renderMentionHighlightedHtml(m.content)
              : esc(m.content))
          : '';
        const innerHtml = `
          ${renderReplyQuoteForMessage(m, uid, false)}
          ${hasReelCard ? renderSharedReelCardHtml(resolvedReel) : ''}
          ${m.content ? `<div class="au-chat-text c-bubble-body-text">${renderedContent}</div>` : ''}
          ${statusMetaHtml}
        `;
        if (typeof bridge.renderCommentDecorationBubbleHtml === 'function' && decId && displayMode !== 'CLASSIC') {
          bubbleBlockHtml = `
            <div class="au-chat-dec-wrap" data-msg-bubble="${esc(m.id)}">
              ${bridge.renderCommentDecorationBubbleHtml({
                authorUserId: m.user_id,
                viewerUserId: uid,
                decorationId: decId,
                bubbleClasses: `au-chat-bubble ${isOwn ? 'is-own' : 'is-other'} ${hasReelCard ? 'has-reel' : ''}`,
                innerHtml
              })}
            </div>
          `;
        } else {
          bubbleBlockHtml = `
            <div class="au-chat-bubble ${isOwn ? 'is-own' : 'is-other'} ${hasReelCard ? 'has-reel' : ''}" data-msg-bubble="${esc(m.id)}">
              ${innerHtml}
            </div>
          `;
        }
      }

      const rowPaletteClass = activePalette && !isSoloSticker && !isReelOnly ? 'has-dec-msg' : '';
      const rowPaletteStyle = activePalette && !isSoloSticker && !isReelOnly ? `style="${activePalette.cssVars}"` : '';
      const senderHeaderHtml = isGrouped
        ? ''
        : yukiReply
          ? `<div class="au-chat-sender-name c-user au-yuki-chat-sender-row"><span>Yuki</span><span class="au-yuki-chat-badge">AI</span>${yukiReply.askedBy ? `<span class="au-yuki-asked-by">to @${esc(yukiReply.askedBy)}</span>` : ''}</div>`
          : canDmAuthor
            ? `<button type="button" class="au-chat-sender-name c-user au-chat-user-trigger" data-open-menu="${esc(m.id)}" title="Message ${esc(effectiveUsername)}">${esc(effectiveUsername)}</button>`
            : `<div class="au-chat-sender-name c-user">${esc(effectiveUsername)}</div>`;

      html += `
        <div class="au-chat-row ${isOwn ? 'is-own' : 'is-other'} ${isGrouped ? 'is-grouped' : ''} ${rowPaletteClass} ${isHighlighted ? 'au-chat-msg-highlight' : ''}" ${rowPaletteStyle} data-msg-id="${esc(m.id)}">
          ${avatarHtml}
          <div class="au-chat-bubble-col">
            ${senderHeaderHtml}
            <div class="au-chat-bubble-line">
              ${bubbleBlockHtml}
              ${quickHoverActions}
            </div>
            ${mentionsRowHtml}
            ${reactionsHtml}
          </div>
        </div>
      `;
    }

    if (state.yukiThinking) {
      html += `
        <div class="au-yuki-thinking-row">
          ${buildYukiAvatarImgHtml(YUKI_DEFAULT_AVATAR, 'width:24px;height:24px;')}
          <div class="au-yuki-thinking-pill">
            <span class="au-yuki-thinking-dots"><i></i><i></i><i></i></span>
            <span>Yuki is thinking…</span>
          </div>
        </div>
      `;
    }

    return html;
  }

  function renderContextMenuHtml() {
    if (!state.contextMenu) return '';
    const msg = state.messages.find((m) => m.id === state.contextMenu.messageId);
    if (!msg || msg.deleted_at) return '';
    const uid = currentUserId();
    const isYukiMsg = Boolean(parseYukiReplyMarker(msg.content));
    const isOwn = Boolean(uid && msg.user_id === uid);
    const canDelete = isOwn || isAdmin();
    const menuWidth = 220;
    const left = Math.min(Math.max(12, state.contextMenu.x), Math.max(12, window.innerWidth - menuWidth - 12));
    const top = Math.min(Math.max(12, state.contextMenu.y), Math.max(12, window.innerHeight - 335));

    return `
      <div class="au-chat-ctx-menu" style="left:${left}px;top:${top}px;" role="menu">
        <div class="au-chat-ctx-reacts">
          ${QUICK_REACTIONS.map((em) => `
            <button type="button" class="au-chat-ctx-react-btn" data-react-msg="${esc(msg.id)}" data-react-emoji="${esc(em)}">${em}</button>
          `).join('')}
        </div>
        ${!isOwn && !isYukiMsg && msg.user_id && onMessageUser ? `<button type="button" class="au-chat-ctx-item is-accent" data-ctx-action="dm" data-msg-target="${esc(msg.id)}">Message ${esc(msg.username || 'user')}</button>` : ''}
        <button type="button" class="au-chat-ctx-item" data-ctx-action="reply" data-msg-target="${esc(msg.id)}">Reply</button>
        ${!isOwn && !isYukiMsg && msg.user_id ? `<button type="button" class="au-chat-ctx-item" data-ctx-action="tag" data-msg-target="${esc(msg.id)}">@ Tag ${esc(msg.username || 'user')}</button>` : ''}
        ${isYukiMsg ? `<button type="button" class="au-chat-ctx-item" data-ctx-action="tag-yuki" data-msg-target="${esc(msg.id)}">Ask @yuki</button>` : ''}
        ${msg.content ? `<button type="button" class="au-chat-ctx-item" data-ctx-action="copy" data-msg-target="${esc(msg.id)}">Copy text</button>` : ''}
        ${isOwn && !isYukiMsg && msg.content ? `<button type="button" class="au-chat-ctx-item" data-ctx-action="edit" data-msg-target="${esc(msg.id)}">Edit message</button>` : ''}
        ${canDelete ? `<button type="button" class="au-chat-ctx-item is-danger" data-ctx-action="delete" data-msg-target="${esc(msg.id)}">Delete message</button>` : ''}
        ${!isOwn && !isYukiMsg ? `<button type="button" class="au-chat-ctx-item is-danger" data-ctx-action="report" data-msg-target="${esc(msg.id)}">Report spam</button>` : ''}
        ${!isOwn && !isYukiMsg ? `<button type="button" class="au-chat-ctx-item is-danger" data-ctx-action="block" data-msg-target="${esc(msg.id)}">Block ${esc(msg.username || 'user')}</button>` : ''}
      </div>
    `;
  }

  function renderModalsHtml() {
    let out = '';
    if (state.reportTargetId) {
      out += `
        <div class="au-feed-modal-backdrop" data-chat-action="close-report">
          <div class="au-feed-modal-card" onclick="event.stopPropagation()">
            <h4>Report Message</h4>
            <p class="au-feed-modal-sub">Help keep Feed Chat welcoming. Briefly describe why you're reporting this message.</p>
            <textarea class="au-feed-modal-textarea" id="au-chat-report-input" rows="3" maxlength="300" placeholder="Spam, harassment, or off-topic abuse...">${esc(state.reportReason)}</textarea>
            <div class="au-feed-modal-actions">
              <button type="button" class="au-feed-btn-secondary" data-chat-action="close-report">Cancel</button>
              <button type="button" class="au-feed-btn-primary" data-chat-action="submit-report" ${state.reportSubmitting ? 'disabled' : ''}>
                ${state.reportSubmitting ? 'Sending...' : 'Submit Report'}
              </button>
            </div>
          </div>
        </div>
      `;
    }
    if (state.blockedPanelOpen) {
      out += `
        <div class="au-feed-modal-backdrop" data-chat-action="close-blocked">
          <div class="au-feed-modal-card" onclick="event.stopPropagation()">
            <h4>Blocked Members</h4>
            ${
              state.blockedUsers.length === 0
                ? `<p class="au-feed-modal-sub">You haven't blocked anyone in Feed Chat.</p>`
                : `<div class="au-chat-blocked-list">
                    ${state.blockedUsers.map((b) => `
                      <div class="au-chat-blocked-row">
                        <span>${esc(b.username)}</span>
                        <button type="button" class="au-feed-btn-secondary au-btn-xs" data-unblock-uid="${esc(b.blocked_user_id)}" data-unblock-name="${esc(b.username)}">Unblock</button>
                      </div>
                    `).join('')}
                  </div>`
            }
            <div class="au-feed-modal-actions">
              <button type="button" class="au-feed-btn-primary" data-chat-action="close-blocked">Done</button>
            </div>
          </div>
        </div>
      `;
    }
    return out;
  }

  function renderMessagesListInPlace(options = {}) {
    const listEl = containerEl?.querySelector('.au-chat-messages');
    if (!listEl) {
      render();
      return;
    }
    const prevScrollTop = listEl.scrollTop;
    const prevDistFromBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight;
    const wasNearBottom = state.isNearBottom || prevDistFromBottom < 90;

    suppressAutoLoad(400);
    listEl.innerHTML = renderMessagesInnerHtml();
    bindMessageListEvents();
    if (!options.skipScrollRestore) {
      if (wasNearBottom) {
        listEl.scrollTop = listEl.scrollHeight;
        state.isNearBottom = true;
      } else {
        listEl.scrollTop = Math.max(0, Math.min(prevScrollTop, Math.max(0, listEl.scrollHeight - listEl.clientHeight)));
      }
    }
    updateJumpLatestPill();
    hydrateEmojis();
  }

  function renderReplyBannerHtml() {
    if (!state.replyTo) return '';
    const previewHtml =
      typeof bridge.renderQuotedPreviewContentHtml === 'function'
        ? bridge.renderQuotedPreviewContentHtml(
            state.replyTo.previewText || (state.replyTo.hasReel ? 'Shared a reel' : 'Message'),
            state.replyTo.stickerCode
          )
        : esc(state.replyTo.previewText || 'Message');

    return `
      <div class="au-chat-reply-banner">
        <div class="au-chat-reply-banner-body">
          <span class="au-chat-reply-banner-label">Replying to ${esc(state.replyTo.senderName)}</span>
          <span class="au-chat-reply-banner-text">${previewHtml}</span>
        </div>
        <button type="button" class="au-chat-reply-cancel" data-chat-action="cancel-reply" aria-label="Cancel reply">✕</button>
      </div>
    `;
  }

  function render() {
    if (!containerEl) return;
    const existingScroller = containerEl.querySelector('.au-chat-messages');
    const hadExistingScroller = Boolean(existingScroller);
    const prevScrollTop = existingScroller ? existingScroller.scrollTop : null;
    const prevWasNearBottom = existingScroller
      ? (existingScroller.scrollHeight - existingScroller.scrollTop - existingScroller.clientHeight < 90)
      : state.isNearBottom;
    const activeEl = document.activeElement;
    const wasComposerFocused = Boolean(activeEl && activeEl.id === 'au-feed-chat-input');
    const prevSelStart = wasComposerFocused && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const prevSelEnd = wasComposerFocused && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    const uid = currentUserId();
    const connClass = state.offline ? 'is-offline' : state.wsStatus === 'connected' ? 'is-live' : 'is-syncing';
    const connText = state.offline ? 'Offline' : state.wsStatus === 'connected' ? 'Live' : 'Reconnecting...';
    const maxTags = bridge.MAX_MENTIONS_PER_CONTENT || 5;
    const mentionCheck = typeof bridge.validateContentMentions === 'function'
      ? bridge.validateContentMentions(state.draft, state.taggedUsers.length)
      : { ok: true, totalMentions: state.taggedUsers.length };
    const composerPreviewHtml =
      typeof bridge.renderComposerEmojiPreviewHtml === 'function'
        ? bridge.renderComposerEmojiPreviewHtml(state.draft)
        : '';

    const prevCharStrip = containerEl.querySelector('#au-chat-char-strip');
    if (prevCharStrip) emojiCharScrollLeft = prevCharStrip.scrollLeft;
    const prevEmojiSecs = containerEl.querySelector('#au-chat-emoji-sections');
    if (prevEmojiSecs) emojiSectionsScrollTop = prevEmojiSecs.scrollTop;

    suppressAutoLoad(450);
    const showMetaRow = Boolean(state.mentionState.active || state.taggedUsers.length > 0 || !mentionCheck.ok);
    const statusCls = state.offline ? 'off' : state.wsStatus === 'connected' ? '' : 'syncing';
    const statusLabel = state.offline ? 'Offline · reconnecting' : state.wsStatus === 'connected' ? 'Live · Community chat' : 'Reconnecting…';
    containerEl.innerHTML = `
      <div class="au-chat-shell">
        <div class="au-chat-header">
          ${onBackToMessages ? `<button type="button" class="au-chat-dm-icon-btn" data-chat-action="back-to-messages" title="Back to Messages" aria-label="Back to Messages"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>` : ''}
          <div class="au-chat-room-avatar" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          </div>
          <div class="au-chat-who">
            <div class="au-chat-room-title">General</div>
            <div class="au-chat-room-status ${statusCls}">${statusLabel}</div>
          </div>
          <div class="au-chat-head-btns">
            ${
              uid
                ? `<button type="button" class="au-chat-dm-icon-btn" data-chat-action="open-blocked" title="Blocked users" aria-label="Manage blocked users">
                     <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                   </button>`
                : ''
            }
          </div>
        </div>

        ${state.offline ? `<div class="au-chat-offline-bar">You are offline. Messages will sync when connection returns.</div>` : ''}

        <div class="au-chat-messages-wrap">
          <div class="au-chat-messages" role="log" aria-live="polite" aria-label="Feed Chat messages">
            ${renderMessagesInnerHtml()}
          </div>
          <button type="button" class="au-chat-jump-btn ${!state.isNearBottom || state.unseenWhileScrolledUp > 0 ? 'visible' : ''}" data-chat-action="jump-latest" aria-label="Scroll to latest messages">
            <span class="au-chat-jump-count" style="display:${state.unseenWhileScrolledUp > 0 ? 'inline-flex' : 'none'};">${state.unseenWhileScrolledUp || ''}</span>
            <span>↓ Latest</span>
          </button>
        </div>

        ${
          uid
            ? `
              <div class="au-chat-composer-wrap">
                <div id="au-feed-mention-dropdown" class="mention-dropdown au-chat-mention-dropdown"></div>
                ${renderReplyBannerHtml()}
                <div id="au-feed-tag-chips-slot">${renderTagChipsHtml()}</div>
                <div id="au-feed-composer-emoji-preview-slot">${composerPreviewHtml}</div>
                ${renderEmojiTrayHtml()}
                <div id="au-feed-composer-meta" class="au-chat-composer-meta ${showMetaRow ? 'is-active' : ''}">
                  <span class="au-chat-mention-hint">Type @ to tag members</span>
                  <span id="au-feed-mention-counter" class="tag-count-pill ${mentionCheck.ok ? '' : 'over-limit'}">${mentionCheck.totalMentions}/${maxTags} tagged</span>
                </div>
                <div class="au-chat-composer-row">
                  <div class="au-chat-input-pill">
                    <textarea id="au-feed-chat-input" class="au-chat-input" rows="1" maxlength="2000" placeholder="${state.replyTo ? `Reply to ${esc(state.replyTo.senderName)}…` : 'Message General…'}">${esc(state.draft)}</textarea>
                    <button type="button" class="au-chat-composer-icon ${state.emojiPickerOpen ? 'active' : ''}" data-chat-action="toggle-emoji" aria-label="Toggle emoji picker" title="Emojis">
                      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>
                    </button>
                  </div>
                  <button type="button" class="au-chat-send-btn" id="au-feed-chat-send" aria-label="Send message" title="Send (Enter)">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                  </button>
                </div>
              </div>
            `
            : ''
        }

        ${renderContextMenuHtml()}
        ${renderModalsHtml()}
      </div>
    `;

    bindShellEvents();
    bindMessageListEvents();
    renderMentionDropdownInPlace();
    hydrateEmojis();

    const nextScroller = containerEl.querySelector('.au-chat-messages');
    if (nextScroller && hadExistingScroller) {
      if (prevWasNearBottom) {
        nextScroller.scrollTop = nextScroller.scrollHeight;
        state.isNearBottom = true;
      } else if (prevScrollTop !== null) {
        nextScroller.scrollTop = Math.max(0, Math.min(prevScrollTop, Math.max(0, nextScroller.scrollHeight - nextScroller.clientHeight)));
      }
      updateJumpLatestPill();
    }
    if (wasComposerFocused) {
      const nextInput = containerEl.querySelector('#au-feed-chat-input');
      if (nextInput) focusInputNoScroll(nextInput, prevSelStart, prevSelEnd);
    }
  }

  function autoResizeComposer(textarea) {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 128)}px`;
  }

  function openContextMenuForMessage(messageId, x, y) {
    state.contextMenu = { messageId, x, y };
    render();
  }

  function closeContextMenu() {
    if (!state.contextMenu) return;
    state.contextMenu = null;
    const el = containerEl?.querySelector('.au-chat-ctx-menu');
    if (el) el.remove();
  }

  function setReplyTargetFromMsg(msg) {
    if (!msg) return;
    const rawBody = String(msg.content || '');
    const parsedYuki = parseYukiReplyMarker(rawBody);
    const bodyForPreview = parsedYuki ? parsedYuki.text : rawBody;
    const sCode = !parsedYuki && typeof bridge.extractFirstStickerCode === 'function'
      ? bridge.extractFirstStickerCode(bodyForPreview)
      : null;
    const sharedAnime = !parsedYuki ? parseAnimeCardMarker(bodyForPreview) : null;
    state.replyTo = {
      messageId: msg.id,
      authorUserId: msg.user_id || null,
      senderName: parsedYuki ? 'Yuki' : (msg.username || 'Member'),
      previewText: sharedAnime
        ? `★ ${sharedAnime.title}`
        : (bodyForPreview ? bodyForPreview.slice(0, 120) : (msg.shared_reel ? `Shared reel: ${msg.shared_reel.title}` : 'Message')),
      stickerCode: sCode,
      decorationId: parsedYuki ? null : resolveEffectiveDecorationId(msg.user_id, msg.comment_decoration_id),
      hasReel: Boolean(msg.shared_reel)
    };
    render();
    focusInputNoScroll(containerEl?.querySelector('#au-feed-chat-input'));
  }

  async function addMentionTagToComposer(uid, uname, avatarKey = 'avatar_1') {
    const cleanName = String(uname || '').trim();
    if (!cleanName) return;
    if (!currentUserId()) {
      bridge.showToast('Sign in to tag or reply to members.', true);
      return;
    }
    if (cleanName.toLowerCase() === 'yuki' || uid === '__yuki__') {
      insertTextAtCursor(state.draft && !/\s$/.test(state.draft) ? ' @yuki ' : '@yuki ');
      return;
    }
    let resolvedUser = uid ? { id: uid, username: cleanName, avatar_key: avatarKey || 'avatar_1' } : null;
    if (!resolvedUser && typeof bridge.searchMentionableUsers === 'function') {
      try {
        const found = await bridge.searchMentionableUsers(cleanName, 10);
        resolvedUser = (found || []).find((u) => String(u.username || '').toLowerCase() === cleanName.toLowerCase()) || null;
      } catch (_) {}
    }
    if (resolvedUser?.id) {
      if (resolvedUser.id === currentUserId()) {
        bridge.showToast('You cannot tag yourself.');
        return;
      }
      const maxTags = bridge.MAX_MENTIONS_PER_CONTENT || 5;
      const check = typeof bridge.validateContentMentions === 'function'
        ? bridge.validateContentMentions(state.draft, state.taggedUsers.length)
        : { totalMentions: state.taggedUsers.length };
      if (check.totalMentions < maxTags && !state.taggedUsers.some((t) => t.id === resolvedUser.id)) {
        state.taggedUsers = [...state.taggedUsers, resolvedUser];
        renderComposerMetaStripsInPlace();
        bridge.showToast(`Tagged @${resolvedUser.username}`);
      } else if (check.totalMentions >= maxTags) {
        bridge.showToast(`Maximum ${maxTags} tagged users per message.`, true);
      }
    } else {
      insertTextAtCursor(state.draft && !/\s$/.test(state.draft) ? ` @${cleanName} ` : `@${cleanName} `);
    }
  }

  function bindTagChipRemoveButtons() {
    containerEl?.querySelectorAll('[data-feed-remove-tag]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute('data-feed-remove-tag'));
        state.taggedUsers = state.taggedUsers.filter((_, i) => i !== idx);
        renderComposerMetaStripsInPlace();
      };
    });
  }

  function bindMessageListEvents() {
    if (!containerEl) return;

    containerEl.querySelectorAll('[data-open-reel]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (state.suppressNextClick) {
          state.suppressNextClick = false;
          return;
        }
        const scroller = containerEl?.querySelector('.au-chat-messages');
        if (scroller) {
          state.savedScrollTop = scroller.scrollTop;
          state.hasSavedScroll = true;
        }
        const ytId = btn.getAttribute('data-open-reel') || '';
        const reelUuid = btn.getAttribute('data-reel-id') || '';
        const reelMeta = {
          ...(isValidUuid(reelUuid) ? { id: reelUuid, reel_id: reelUuid } : {}),
          youtube_id: ytId,
          embed_url: `https://www.youtube.com/embed/${ytId}`,
          title: btn.getAttribute('data-reel-title') || 'Shared Anime Reel',
          channel_title: btn.getAttribute('data-reel-channel') || 'Creator',
          channel_id: btn.getAttribute('data-reel-channel-id') || '',
          thumbnail_url: sanitizeReelThumbUrl(btn.getAttribute('data-reel-thumb'), ytId),
          content_type: btn.getAttribute('data-reel-cat') || 'anime_edit',
          category: btn.getAttribute('data-reel-cat') || 'anime_edit',
          is_vertical: btn.getAttribute('data-reel-vertical') !== '0',
          source: btn.getAttribute('data-reel-source') || 'youtube',
          from_shared_chat: true
        };
        if (typeof onOpenReel === 'function') onOpenReel(reelMeta);
      };
    });

    containerEl.querySelectorAll('[data-chat-open-anime]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const aid = Number(btn.getAttribute('data-chat-open-anime') || 0);
        if (aid > 0 && typeof bridge.onOpenAnimeDetail === 'function') {
          bridge.onOpenAnimeDetail(aid);
        }
      };
    });

    containerEl.querySelectorAll('[data-jump-msg], [data-jump-comment]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const mid = btn.getAttribute('data-jump-msg') || btn.getAttribute('data-jump-comment');
        if (mid) scrollToMessageById(mid);
      };
    });

    containerEl.querySelectorAll('[data-mention-click-name]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const uname = btn.getAttribute('data-mention-click-name') || '';
        const uid = btn.getAttribute('data-mention-click-uid') || '';
        addMentionTagToComposer(uid, uname);
      };
    });

    containerEl.querySelectorAll('[data-react-msg]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const mid = btn.getAttribute('data-react-msg');
        const em = btn.getAttribute('data-react-emoji');
        closeContextMenu();
        if (mid && em) toggleReaction(mid, em);
      };
    });

    containerEl.querySelectorAll('[data-quick-reply]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const mid = btn.getAttribute('data-quick-reply');
        const msg = state.messages.find((m) => m.id === mid);
        if (msg) setReplyTargetFromMsg(msg);
      };
    });

    containerEl.querySelectorAll('[data-open-menu]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const mid = btn.getAttribute('data-open-menu');
        const rect = btn.getBoundingClientRect();
        openContextMenuForMessage(mid, rect.left - 170, rect.bottom + 6);
      };
    });

    // Desktop right-click + Mobile 450ms long-press context menu on message bubbles
    containerEl.querySelectorAll('[data-msg-bubble]').forEach((bubble) => {
      const mid = bubble.getAttribute('data-msg-bubble');
      bubble.oncontextmenu = (e) => {
        if (e.target.closest('textarea, input')) return;
        const msg = state.messages.find((m) => m.id === mid);
        if (!msg || msg.deleted_at || msg._pending) return;
        e.preventDefault();
        bubble.classList.remove('is-pressing');
        openContextMenuForMessage(mid, e.clientX, e.clientY);
      };

      let lpTimer = null;
      let startX = 0;
      let startY = 0;
      const clearLp = () => {
        if (lpTimer) {
          clearTimeout(lpTimer);
          lpTimer = null;
        }
        bubble.classList.remove('is-pressing');
      };
      bubble.addEventListener(
        'touchstart',
        (e) => {
          if (e.target.closest('textarea, input, button')) return;
          const msg = state.messages.find((m) => m.id === mid);
          if (!msg || msg.deleted_at || msg._pending) return;
          const touch = e.touches && e.touches[0];
          if (!touch) return;
          startX = touch.clientX;
          startY = touch.clientY;
          bubble.classList.add('is-pressing');
          lpTimer = setTimeout(() => {
            lpTimer = null;
            bubble.classList.remove('is-pressing');
            state.suppressNextClick = true;
            try { window.getSelection()?.removeAllRanges(); } catch (_) {}
            try { navigator.vibrate?.(12); } catch (_) {}
            openContextMenuForMessage(mid, startX, startY);
          }, 450);
        },
        { passive: true }
      );
      bubble.addEventListener(
        'touchmove',
        (e) => {
          const touch = e.touches && e.touches[0];
          if (!touch || Math.hypot(touch.clientX - startX, touch.clientY - startY) > 8) {
            clearLp();
          }
        },
        { passive: true }
      );
      bubble.addEventListener('touchend', clearLp, { passive: true });
      bubble.addEventListener('touchcancel', clearLp, { passive: true });
    });

    containerEl.querySelectorAll('[data-retry-msg]').forEach((btn) => {
      btn.onclick = () => {
        const tmpId = btn.getAttribute('data-retry-msg');
        const failed = state.messages.find((m) => m.id === tmpId);
        if (!failed) return;
        sendMessage({
          text: failed.content,
          sharedReel: failed.shared_reel,
          replyTo: failed.reply_to,
          taggedUsers: failed.tagged_users_retry || [],
          retryTempId: tmpId
        });
      };
    });

    containerEl.querySelectorAll('[data-edit-input]').forEach((ta) => {
      ta.oninput = () => {
        state.editingDraft = ta.value;
      };
      ta.onkeydown = (e) => {
        if (e.key === 'Escape') {
          state.editingMessageId = null;
          state.editingDraft = '';
          renderMessagesListInPlace();
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const mid = ta.getAttribute('data-edit-input');
          if (mid) saveEditedMessage(mid, ta.value);
        }
      };
    });

    containerEl.querySelectorAll('[data-chat-action="load-older"]').forEach((btn) => {
      btn.onclick = () => fetchMessagesPage(false);
    });
    containerEl.querySelectorAll('[data-chat-action="retry-load"]').forEach((btn) => {
      btn.onclick = () => fetchMessagesPage(true);
    });
    containerEl.querySelectorAll('[data-chat-action="cancel-edit"]').forEach((btn) => {
      btn.onclick = () => {
        state.editingMessageId = null;
        state.editingDraft = '';
        renderMessagesListInPlace();
      };
    });
    containerEl.querySelectorAll('[data-chat-action="save-edit"]').forEach((btn) => {
      btn.onclick = () => {
        const mid = btn.getAttribute('data-msg-target');
        if (mid) saveEditedMessage(mid, state.editingDraft);
      };
    });
  }

  function bindShellEvents() {
    if (!containerEl) return;

    const scroller = containerEl.querySelector('.au-chat-messages');
    if (scroller) {
      scroller.onscroll = () => {
        const distFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        state.isNearBottom = distFromBottom < 90;
        if (state.isNearBottom && state.unseenWhileScrolledUp > 0) {
          state.unseenWhileScrolledUp = 0;
          state.firstUnreadMessageId = null;
          scheduleMarkRead();
        }
        updateJumpLatestPill();

        if (
          Date.now() >= suppressAutoLoadUntil &&
          scroller.scrollHeight > scroller.clientHeight + 80 &&
          scroller.scrollTop < 70 &&
          state.hasMore &&
          !state.loadingOlder &&
          !state.loadingInitial
        ) {
          fetchMessagesPage(false);
        }
      };
    }

    const inputEl = containerEl.querySelector('#au-feed-chat-input');
    const sendBtn = containerEl.querySelector('#au-feed-chat-send');

    const triggerYukiGeneralReply = async (promptText, senderName) => {
      if (typeof bridge.askYukiInChat !== 'function') return;
      state.yukiThinking = true;
      state.yukiThinkingFor = senderName || 'Member';
      if (state.active) {
        renderMessagesListInPlace();
        scrollToBottom(true);
      }
      try {
        const history = (state.messages || [])
          .filter((m) => m && !m.deleted_at && !m._failed && m.content)
          .slice(-11, -1)
          .map((m) => {
            const yr = parseYukiReplyMarker(m.content);
            if (yr) return { role: 'model', text: yr.text };
            return { role: 'user', text: `${m.username || 'Member'}: ${String(m.content).slice(0, 400)}` };
          });
        const ans = await bridge.askYukiInChat({
          prompt: promptText,
          history,
          senderName: senderName || 'Member',
          channelType: 'general'
        });
        state.yukiThinking = false;
        state.yukiThinkingFor = '';
        if (ans?.text) {
          const encoded = encodeYukiReplyMarker({
            askedBy: senderName || 'Member',
            emotion: ans.emotion || 'smug',
            expr: ans.expressionUrl || YUKI_DEFAULT_AVATAR,
            text: ans.text
          });
          await sendMessage({ text: encoded, taggedUsers: [], isYukiAutoReply: true });
        } else if (state.active) {
          renderMessagesListInPlace();
        }
      } catch (_) {
        state.yukiThinking = false;
        state.yukiThinkingFor = '';
        if (state.active) renderMessagesListInPlace();
      }
    };

    const doSend = async () => {
      const text = String(inputEl?.value ?? state.draft ?? '').trim();
      if (!text) return;
      const shouldAskYuki = YUKI_MENTION_RE.test(text) && !parseYukiReplyMarker(text);
      const replyPayload = state.replyTo ? { ...state.replyTo } : null;
      const tagsPayload = [...state.taggedUsers];
      state.draft = '';
      state.taggedUsers = [];
      state.replyTo = null;
      state.emojiPickerOpen = false;
      state.mentionState = { active: false, query: '', start: -1, end: -1, users: [], selectedIdx: 0 };
      if (inputEl) {
        inputEl.value = '';
        autoResizeComposer(inputEl);
      }
      render();
      focusInputNoScroll(containerEl?.querySelector('#au-feed-chat-input'));
      const sentOk = await sendMessage({ text, replyTo: replyPayload, taggedUsers: tagsPayload });
      if (sentOk && shouldAskYuki) {
        const myProf = bridge.getProfile?.();
        const myName = myProf?.username || sentOk?.username || 'Member';
        triggerYukiGeneralReply(text, myName);
      }
    };

    if (inputEl) {
      autoResizeComposer(inputEl);
      inputEl.oninput = () => {
        state.draft = inputEl.value;
        autoResizeComposer(inputEl);
        renderComposerMetaStripsInPlace();
        checkComposerMentionQuery(inputEl);
      };
      inputEl.onkeydown = (e) => {
        if (state.mentionState.active && state.mentionState.users.length > 0) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            state.mentionState.selectedIdx = (state.mentionState.selectedIdx + 1) % state.mentionState.users.length;
            renderMentionDropdownInPlace();
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            state.mentionState.selectedIdx =
              (state.mentionState.selectedIdx - 1 + state.mentionState.users.length) % state.mentionState.users.length;
            renderMentionDropdownInPlace();
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            state.mentionState = { active: false, query: '', start: -1, end: -1, users: [], selectedIdx: 0 };
            renderMentionDropdownInPlace();
            return;
          }
          if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            const picked = state.mentionState.users[state.mentionState.selectedIdx] || state.mentionState.users[0];
            if (picked) applySelectedMention(picked);
            return;
          }
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          doSend();
        }
      };
    }
    if (sendBtn) {
      sendBtn.onclick = () => doSend();
    }

    bindTagChipRemoveButtons();

    const charStripEl = containerEl.querySelector('#au-chat-char-strip');
    if (charStripEl) {
      charStripEl.scrollLeft = emojiCharScrollLeft;
      charStripEl.addEventListener('scroll', () => { emojiCharScrollLeft = charStripEl.scrollLeft; }, { passive: true });
    }
    const setActiveEmojiGroup = (key, revealInStrip = false) => {
      if (!key) return;
      state.activeEmojiGroupKey = key;
      containerEl.querySelectorAll('[data-emoji-group-jump]').forEach((c) => {
        const isMatch = c.getAttribute('data-emoji-group-jump') === key;
        c.classList.toggle('active', isMatch);
        if (isMatch && revealInStrip && charStripEl) {
          const cLeft = c.offsetLeft;
          const cRight = cLeft + c.offsetWidth;
          if (cLeft < charStripEl.scrollLeft + 4) {
            charStripEl.scrollTo({ left: Math.max(0, cLeft - 8), behavior: 'smooth' });
          } else if (cRight > charStripEl.scrollLeft + charStripEl.clientWidth - 4) {
            charStripEl.scrollTo({ left: Math.max(0, cRight - charStripEl.clientWidth + 8), behavior: 'smooth' });
          }
        }
      });
      containerEl.querySelectorAll('[data-emoji-section]').forEach((sec) => {
        sec.classList.toggle('is-focused', sec.getAttribute('data-emoji-section') === key);
      });
    };

    const emojiSecsEl = containerEl.querySelector('#au-chat-emoji-sections');
    if (emojiSecsEl) {
      emojiSecsEl.scrollTop = emojiSectionsScrollTop;
      let spyRaf = 0;
      emojiSecsEl.addEventListener('scroll', () => {
        emojiSectionsScrollTop = emojiSecsEl.scrollTop;
        if (Date.now() < emojiSpySuppressUntil || spyRaf) return;
        spyRaf = requestAnimationFrame(() => {
          spyRaf = 0;
          if (!emojiSecsEl.isConnected) return;
          const secEls = Array.from(emojiSecsEl.querySelectorAll('[data-emoji-section]:not([data-emoji-section="__top__"])'));
          if (!secEls.length) return;
          const atBottom = emojiSecsEl.scrollTop + emojiSecsEl.clientHeight >= emojiSecsEl.scrollHeight - 6;
          let matchedKey = secEls[0].getAttribute('data-emoji-section');
          if (atBottom) {
            matchedKey = secEls[secEls.length - 1].getAttribute('data-emoji-section');
          } else {
            const probeTop = emojiSecsEl.getBoundingClientRect().top + 16;
            for (const sec of secEls) {
              if (sec.getBoundingClientRect().top <= probeTop) {
                matchedKey = sec.getAttribute('data-emoji-section');
              } else {
                break;
              }
            }
          }
          if (matchedKey && matchedKey !== state.activeEmojiGroupKey) {
            setActiveEmojiGroup(matchedKey, true);
          }
        });
      }, { passive: true });
    }

    containerEl.querySelectorAll('[data-emoji-group-jump]').forEach((btn) => {
      btn.onclick = () => {
        const key = btn.getAttribute('data-emoji-group-jump');
        const idx = btn.getAttribute('data-emoji-sec-idx');
        setActiveEmojiGroup(key, true);
        const target = containerEl.querySelector(`#au-chat-emoji-sec-${idx}`);
        if (target && emojiSecsEl) {
          emojiSpySuppressUntil = Date.now() + 700;
          const boxRect = emojiSecsEl.getBoundingClientRect();
          const targetRect = target.getBoundingClientRect();
          const top = Math.max(0, Math.round(emojiSecsEl.scrollTop + (targetRect.top - boxRect.top) - 6));
          emojiSecsEl.scrollTo({ top, behavior: 'smooth' });
          emojiSectionsScrollTop = top;
        }
      };
    });

    containerEl.querySelectorAll('[data-insert-custom-emoji]').forEach((btn) => {
      btn.onclick = () => {
        const eid = btn.getAttribute('data-insert-custom-emoji') || '';
        if (eid) insertTextAtCursor(`[emoji:${eid}]`);
      };
    });

    containerEl.querySelectorAll('[data-insert-emoji]').forEach((btn) => {
      btn.onclick = () => {
        const em = btn.getAttribute('data-insert-emoji') || '';
        if (em) insertTextAtCursor(em);
      };
    });

    containerEl.querySelectorAll('[data-chat-action]').forEach((btn) => {
      const act = btn.getAttribute('data-chat-action');
      if (act === 'load-older' || act === 'retry-load' || act === 'cancel-edit' || act === 'save-edit') return;
      btn.onclick = () => {
        if (act === 'jump-latest') {
          scrollToBottom(true);
          scheduleMarkRead();
        } else if (act === 'cancel-reply') {
          state.replyTo = null;
          render();
        } else if (act === 'toggle-emoji') {
          state.emojiPickerOpen = !state.emojiPickerOpen;
          if (state.emojiPickerOpen && isMobileLikeViewport()) {
            const curInp = containerEl?.querySelector('#au-feed-chat-input');
            if (curInp && document.activeElement === curInp) {
              lastChatCaret = curInp.selectionStart ?? curInp.value.length;
              curInp.blur();
            }
          }
          if (state.emojiPickerOpen && bridge.EmojiCacheManager?.ensureMetadata) {
            bridge.EmojiCacheManager.ensureMetadata(false).then(() => {
              if (state.active && state.emojiPickerOpen) render();
            });
          }
          render();
        } else if (act === 'back-to-messages') {
          if (typeof onBackToMessages === 'function') onBackToMessages();
        } else if (act === 'open-blocked') {
          state.blockedPanelOpen = true;
          loadBlockedUsers().then(() => render());
        } else if (act === 'close-blocked') {
          state.blockedPanelOpen = false;
          render();
        } else if (act === 'close-report') {
          state.reportTargetId = null;
          state.reportReason = '';
          render();
        } else if (act === 'submit-report') {
          submitReport();
        }
      };
    });

    containerEl.querySelectorAll('[data-ctx-action]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const act = btn.getAttribute('data-ctx-action');
        const mid = btn.getAttribute('data-msg-target');
        const msg = state.messages.find((m) => m.id === mid);
        state.contextMenu = null;
        if (!msg) {
          render();
          return;
        }
        if (act === 'dm') {
          render();
          if (typeof onMessageUser === 'function' && msg.user_id) {
            onMessageUser({
              id: msg.user_id,
              username: msg.username || 'Member',
              avatar_key: msg.avatar_key || 'avatar_1',
              avatar_url: msg.avatar_url || ''
            });
          }
        } else if (act === 'reply') {
          setReplyTargetFromMsg(msg);
        } else if (act === 'tag') {
          render();
          addMentionTagToComposer(msg.user_id, msg.username || 'Member', msg.avatar_key || 'avatar_1');
        } else if (act === 'tag-yuki') {
          render();
          addMentionTagToComposer('__yuki__', 'yuki', 'yuki_bot');
        } else if (act === 'copy') {
          const parsedYuki = parseYukiReplyMarker(msg.content || '');
          const rawCopy = parsedYuki ? parsedYuki.text : (msg.content || '');
          const plain = typeof bridge.formatPlainPreviewWithEmojis === 'function'
            ? bridge.formatPlainPreviewWithEmojis(rawCopy)
            : rawCopy;
          navigator.clipboard?.writeText?.(plain).then(() => bridge.showToast('Message copied.')).catch(() => {});
          render();
        } else if (act === 'edit') {
          state.editingMessageId = msg.id;
          state.editingDraft = msg.content || '';
          render();
          containerEl?.querySelector(`[data-edit-input="${CSS.escape(msg.id)}"]`)?.focus();
        } else if (act === 'delete') {
          render();
          deleteMessage(msg.id);
        } else if (act === 'report') {
          state.reportTargetId = msg.id;
          state.reportReason = '';
          render();
          containerEl?.querySelector('#au-chat-report-input')?.focus();
        } else if (act === 'block') {
          render();
          toggleBlockUser(msg.user_id, msg.username || 'user');
        }
      };
    });

    const reportInput = containerEl.querySelector('#au-chat-report-input');
    if (reportInput) {
      reportInput.oninput = () => {
        state.reportReason = reportInput.value;
      };
    }

    containerEl.querySelectorAll('[data-unblock-uid]').forEach((btn) => {
      btn.onclick = () => {
        const uid = btn.getAttribute('data-unblock-uid');
        const name = btn.getAttribute('data-unblock-name') || 'user';
        if (uid) toggleBlockUser(uid, name);
      };
    });
  }

  function attachMobileKeyboardSupport() {
    if (viewportCleanup) viewportCleanup();
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const vv = window.visualViewport;
    const feedRoot = document.getElementById('au-unified-feed-root');
    document.documentElement.classList.add('au-feed-chat-open');
    document.body.classList.add('au-feed-chat-open');

    let baselineHeight = Math.max(window.innerHeight || 0, vv ? vv.height : 0);
    let lastWidth = window.innerWidth || 0;
    const timers = [];

    const clearRootViewportInline = () => {
      if (!feedRoot) return;
      feedRoot.classList.remove('is-chat-keyboard-open');
      feedRoot.style.position = '';
      feedRoot.style.top = '';
      feedRoot.style.left = '';
      feedRoot.style.width = '';
      feedRoot.style.height = '';
      feedRoot.style.right = '';
      feedRoot.style.bottom = '';
      feedRoot.style.zIndex = '';
    };

    const syncViewport = () => {
      if (!containerEl || !state.active) return;
      const curW = window.innerWidth || 0;
      const curH = vv ? vv.height : (window.innerHeight || 0);
      if (Math.abs(curW - lastWidth) > 40) {
        lastWidth = curW;
        baselineHeight = Math.max(window.innerHeight || 0, curH);
      } else if (curH > baselineHeight) {
        baselineHeight = curH;
      }

      const isMobile = curW <= 599;
      const visualDelta = vv ? (window.innerHeight - vv.height) : 0;
      const layoutDelta = baselineHeight - curH;
      const kbOpen = visualDelta > 80 || layoutDelta > 110;

      document.documentElement.classList.toggle('au-chat-keyboard-open', kbOpen);
      document.body.classList.toggle('au-chat-keyboard-open', kbOpen);
      containerEl.style.removeProperty('--au-keyboard-offset');

      if (feedRoot && (isMobile || kbOpen)) {
        if (kbOpen && vv) {
          feedRoot.classList.add('is-chat-keyboard-open');
          feedRoot.style.position = 'fixed';
          feedRoot.style.top = `${Math.max(0, Math.round(vv.offsetTop))}px`;
          feedRoot.style.left = `${Math.max(0, Math.round(vv.offsetLeft))}px`;
          feedRoot.style.width = `${Math.round(vv.width)}px`;
          feedRoot.style.height = `${Math.round(vv.height)}px`;
          feedRoot.style.right = 'auto';
          feedRoot.style.bottom = 'auto';
          feedRoot.style.zIndex = '65';
        } else {
          clearRootViewportInline();
        }
      } else {
        clearRootViewportInline();
      }

      if (kbOpen) {
        suppressAutoLoad(500);
        if (window.scrollY !== 0 || window.scrollX !== 0) {
          try { window.scrollTo(0, 0); } catch (_) {}
        }
        if (state.isNearBottom) {
          requestAnimationFrame(() => scrollToBottom(false));
        }
      }
    };

    const onFocusIn = (e) => {
      if (e.target && e.target.id === 'au-feed-chat-input') {
        if (isMobileLikeViewport() && state.emojiPickerOpen) {
          state.emojiPickerOpen = false;
          const tray = containerEl?.querySelector('.au-chat-emoji-tray');
          if (tray) tray.remove();
          containerEl?.querySelector('[data-chat-action="toggle-emoji"]')?.classList.remove('active');
        }
        suppressAutoLoad(500);
        syncViewport();
        timers.push(setTimeout(syncViewport, 120));
        timers.push(setTimeout(syncViewport, 300));
      }
    };
    const onFocusOut = () => {
      timers.push(setTimeout(syncViewport, 140));
    };

    if (vv) {
      vv.addEventListener('resize', syncViewport);
      vv.addEventListener('scroll', syncViewport);
    }
    window.addEventListener('resize', syncViewport);
    containerEl?.addEventListener('focusin', onFocusIn);
    containerEl?.addEventListener('focusout', onFocusOut);
    syncViewport();

    viewportCleanup = () => {
      timers.forEach((id) => clearTimeout(id));
      if (vv) {
        vv.removeEventListener('resize', syncViewport);
        vv.removeEventListener('scroll', syncViewport);
      }
      window.removeEventListener('resize', syncViewport);
      containerEl?.removeEventListener('focusin', onFocusIn);
      containerEl?.removeEventListener('focusout', onFocusOut);
      document.documentElement.classList.remove('au-feed-chat-open', 'au-chat-keyboard-open');
      document.body.classList.remove('au-feed-chat-open', 'au-chat-keyboard-open');
      clearRootViewportInline();
      if (containerEl) containerEl.style.removeProperty('--au-keyboard-offset');
    };
  }

  function attachGlobalListeners() {
    if (!globalClickCleanup) {
      const onDocClick = (e) => {
        if (state.contextMenu && !e.target?.closest?.('.au-chat-ctx-menu, [data-open-menu]')) {
          closeContextMenu();
        }
        if (state.mentionState.active && !e.target?.closest?.('#au-feed-mention-dropdown, #au-feed-chat-input')) {
          state.mentionState = { active: false, query: '', start: -1, end: -1, users: [], selectedIdx: 0 };
          renderMentionDropdownInPlace();
        }
      };
      const onDocKeydown = (e) => {
        if (!state.active || !currentUserId()) return;
        if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key.length !== 1) return;
        if (state.editingMessageId || state.reportTargetId || state.blockedPanelOpen) return;
        if (
          document.body.classList.contains('yuki-modal-open') ||
          document.body.classList.contains('livtrak-modal-open')
        ) {
          return;
        }
        const active = document.activeElement;
        if (active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)) return;
        const inp = containerEl?.querySelector('#au-feed-chat-input');
        if (inp && !inp.disabled) {
          focusInputNoScroll(inp);
        }
      };
      document.addEventListener('click', onDocClick);
      document.addEventListener('keydown', onDocKeydown);
      globalClickCleanup = () => {
        document.removeEventListener('click', onDocClick);
        document.removeEventListener('keydown', onDocKeydown);
      };
    }
    if (!onlineBound) {
      onlineBound = () => {
        state.offline = false;
        syncConnectionPill();
        ensureRealtimeConnected();
        if (state.active) fetchMessagesPage(true);
      };
      offlineBound = () => {
        state.offline = true;
        syncConnectionPill();
        if (state.active) render();
      };
      window.addEventListener('online', onlineBound);
      window.addEventListener('offline', offlineBound);
    }
  }

  return {
    mount(el, callbacks = {}) {
      containerEl = el;
      onOpenReel = callbacks.onOpenReel || null;
      onBackToMessages = callbacks.onBackToMessages || null;
      onMessageUser = callbacks.onMessageUser || null;
      if (callbacks.onUnreadChange) onUnreadChange = callbacks.onUnreadChange;
      if (callbacks.targetMessageId) {
        state.pendingJumpMessageId = String(callbacks.targetMessageId);
      }
      state.active = true;
      attachGlobalListeners();
      attachMobileKeyboardSupport();
      ensureRealtimeConnected();
      loadBlockedUsers();
      if (bridge.EmojiCacheManager?.ensureMetadata) {
        bridge.EmojiCacheManager.ensureMetadata(false).then(() => {
          if (state.active) hydrateEmojis();
        });
      }
      suppressAutoLoad(650);
      render();
      if (state.messages.length === 0) {
        fetchMessagesPage(true);
      } else if (state.pendingJumpMessageId) {
        const jumpId = state.pendingJumpMessageId;
        state.pendingJumpMessageId = null;
        setTimeout(() => scrollToMessageById(jumpId), 80);
        scheduleMarkRead();
      } else if (
        callbacks.preserveScroll &&
        !state.isNearBottom &&
        state.hasSavedScroll &&
        state.savedScrollTop !== null &&
        state.savedScrollTop > 40
      ) {
        const scroller = containerEl?.querySelector('.au-chat-messages');
        if (scroller) {
          suppressAutoLoad(500);
          scroller.scrollTop = Math.min(state.savedScrollTop, Math.max(0, scroller.scrollHeight - scroller.clientHeight));
          const distFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
          state.isNearBottom = distFromBottom < 90;
          updateJumpLatestPill();
        }
        if (state.isNearBottom) scheduleMarkRead();
      } else {
        scrollToBottom(false);
        scheduleMarkRead();
      }
      if (currentUserId() && !state.editingMessageId && !state.reportTargetId && !state.blockedPanelOpen) {
        const inp = containerEl?.querySelector('#au-feed-chat-input');
        if (inp && !inp.disabled) {
          focusInputNoScroll(inp);
          requestAnimationFrame(() => {
            if (state.active) {
              const curInp = containerEl?.querySelector('#au-feed-chat-input');
              if (curInp && !curInp.disabled) focusInputNoScroll(curInp);
            }
          });
        }
      }
    },
    unmount() {
      const scroller = containerEl?.querySelector('.au-chat-messages');
      if (scroller && scroller.scrollHeight > scroller.clientHeight && scroller.scrollTop > 40 && !state.isNearBottom) {
        state.savedScrollTop = scroller.scrollTop;
        state.hasSavedScroll = true;
      } else {
        state.savedScrollTop = null;
        state.hasSavedScroll = false;
      }
      state.active = false;
      state.contextMenu = null;
      state.emojiPickerOpen = false;
      state.mentionState = { active: false, query: '', start: -1, end: -1, users: [], selectedIdx: 0 };
      if (viewportCleanup) {
        viewportCleanup();
        viewportCleanup = null;
      }
      containerEl = null;
    },
    openMessageById(messageId) {
      if (!messageId) return;
      state.pendingJumpMessageId = String(messageId);
      if (state.active && state.messages.length > 0 && !state.loadingInitial) {
        const jumpId = state.pendingJumpMessageId;
        state.pendingJumpMessageId = null;
        scrollToMessageById(jumpId);
      }
    },
    syncOwnCustomization(patch = {}) {
      const uid = patch.userId || currentUserId();
      if (!uid) return;
      const existing = profileCache.get(uid) || {};
      const nextUrl =
        patch.avatarUrl !== undefined
          ? (patch.avatarUrl || null)
          : (existing.avatar_url !== undefined ? existing.avatar_url : (bridge.getProfile()?.avatarUrl || null));
      const nextKey = patch.avatarKey
        ? normalizeAvatarKey(patch.avatarKey, nextUrl)
        : (existing.avatar_key || bridge.getProfile()?.avatarKey || 'avatar_1');
      const nextDec =
        patch.commentDecorationId !== undefined
          ? normDecId(patch.commentDecorationId)
          : (existing.comment_decoration_id !== undefined
              ? existing.comment_decoration_id
              : normDecId(bridge.getProfile()?.commentDecorationId));
      const nextName = patch.username || existing.username || bridge.getProfile()?.username || 'You';
      profileCache.set(uid, {
        ...existing,
        username: nextName,
        avatar_key: nextKey,
        avatar_url: nextUrl,
        comment_decoration_id: nextDec
      });
      state.messages = state.messages.map((m) => {
        let next = m;
        if (m.user_id === uid) {
          next = { ...next, username: nextName, avatar_key: nextKey, avatar_url: nextUrl, comment_decoration_id: nextDec };
        }
        if (next.reply_to && (next.reply_to.authorUserId === uid || next.reply_to.author_user_id === uid)) {
          next = {
            ...next,
            reply_to: { ...next.reply_to, senderName: nextName, decorationId: nextDec }
          };
        }
        return next;
      });
      if (state.active) {
        renderMessagesListInPlace();
        const replyBannerWrap = containerEl?.querySelector('.au-chat-reply-banner');
        if (replyBannerWrap && state.replyTo?.authorUserId === uid) {
          render();
        }
      }
    },
    async shareReelToChat(reel) {
      if (!reel || !isValidYouTubeId(reel.youtube_id)) {
        bridge.showToast('Unable to share this reel.', true);
        return false;
      }
      const reelUuid = String(reel.id || reel.reel_id || '').trim();
      const sharedReel = {
        ...(isValidUuid(reelUuid) ? { id: reelUuid, reel_id: reelUuid } : {}),
        youtube_id: reel.youtube_id,
        title: String(reel.title || 'Anime Reel').slice(0, 200),
        channel_title: String(reel.channel_title || 'Creator').slice(0, 120),
        channel_id: String(reel.channel_id || '').slice(0, 80),
        thumbnail_url: sanitizeReelThumbUrl(reel.thumbnail_url, reel.youtube_id),
        source: reel.source || 'youtube',
        content_type: reel.content_type || reel.category || 'anime_edit',
        category: reel.category || reel.content_type || 'anime_edit',
        is_vertical: reel.is_vertical !== false,
        unavailable: false
      };
      return sendMessage({ text: '', sharedReel });
    },
    async shareAnimeToChat(anime) {
      const marker = encodeAnimeCardMarker(anime);
      if (!marker) {
        bridge.showToast('Unable to share this anime.', true);
        return false;
      }
      return sendMessage({ text: marker });
    },
    initBackgroundUnread(cb) {
      if (cb) onUnreadChange = cb;
      if (!currentUserId()) {
        disconnectRealtime();
        state.unreadCount = 0;
        notifyUnread();
        return;
      }
      refreshUnreadCount();
      ensureRealtimeConnected();
    },
    disconnect() {
      disconnectRealtime();
      state.messages = [];
      state.unreadCount = 0;
      state.savedScrollTop = null;
      state.hasSavedScroll = false;
      state.blockedSet = new Set();
      state.blockedUsers = [];
      state.replyTo = null;
      state.pendingJumpMessageId = null;
      profileCache.clear();
      reelRefCache.clear();
      notifyUnread();
    },
    getUnreadCount() {
      return state.unreadCount;
    },
    getSavedScrollTop() {
      return state.savedScrollTop;
    }
  };
}
