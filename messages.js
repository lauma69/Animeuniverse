// ============================================================================
// ANIME UNIVERSE — 1-to-1 Direct Messaging Controller (Obsidian & Gold UI)
// Implements the exact AnimeUniverse — Messages design with real Supabase
// backend, private media, dynamic emoji folders, live GIFs & Realtime WS.
// ============================================================================

import {
  createMessagesService,
  isSafeHttpUrl,
  isSafeHttpsUrl,
  makeClientNonce
} from './messages-service.js?v=2.99.54';
import { createDmE2eeEngine, E2EE_PROTOCOL, E2EE_VERSION } from './dm-e2ee.js?v=2.99.59';

const DRAFTS_KEY = 'au_dm_drafts_v1';
const GIF_KEY_STORAGE = 'au_giphy_api_key';
const GIF_RECENTS_KEY = 'au_dm_gif_recents_v1';
const GIF_FAVS_KEY = 'au_dm_gif_favs_v1';
const BOOKMARKS_KEY = 'au_dm_bookmarks_v1';

const QUICK_REACTIONS = ['🔥', '❤️', '😂', '😭', '✅', '👏'];
const UNICODE_EMOJIS = [
  '😀', '😂', '🥹', '😍', '🤩', '😎', '😭', '😪', '😤', '🤯', '🤔', '😏', '😌', '🥰', '😴', '😇', '🙃',
  '🔥', '✨', '⭐', '💫', '❤️', '🧡', '💛', '💜', '🖤', '💯', '👏', '🙌', '👍', '👎', '🤝', '🫡',
  '👀', '🎬', '🎵', '🎧', '⚔️', '🌸', '🌙', '⚡', '🍿', '🎉', '💀', '🙏', '🫶', '☕', '🍵', '🎮',
  '🏳️‍🌈', '🏳️', '🏴', '⬛', '⬜', '🔴', '🟡', '🟢', '🔵', '🟣', '🔶', '💎', '👑', '🚀', '✅', '❌'
];

const GIF_CATEGORIES = [
  { id: 'trending', label: 'Trending', q: '' },
  { id: 'favorites', label: '★ Favs', q: '' },
  { id: 'recent', label: 'Recent', q: '' },
  { id: 'anime', label: 'Anime', q: 'anime' },
  { id: 'happy', label: 'Happy', q: 'anime happy' },
  { id: 'laugh', label: 'Laugh', q: 'anime laugh' },
  { id: 'love', label: 'Love', q: 'anime love' },
  { id: 'cry', label: 'Cry', q: 'anime cry' },
  { id: 'angry', label: 'Angry', q: 'anime angry' },
  { id: 'shock', label: 'Shock', q: 'anime shock' },
  { id: 'smug', label: 'Smug', q: 'anime smug' },
  { id: 'sleepy', label: 'Sleepy', q: 'anime sleepy' },
  { id: 'blush', label: 'Blush', q: 'anime blush' },
  { id: 'hype', label: 'Hype', q: 'anime hype' },
  { id: 'wave', label: 'Wave', q: 'anime wave' }
];

const REPORT_REASONS = [
  'Harassment or bullying',
  'Spam or unwanted promotion',
  'Inappropriate content',
  'Impersonation',
  'Other violation'
];

const ICONS = {
  plus: `<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  gear: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.74 0-1.25.4-1.51 1z"/></svg>`,
  search: `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
  reels: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4"/><polygon points="10 8.5 16 12 10 15.5 10 8.5" fill="currentColor" stroke="none"/></svg>`,
  back: `<svg viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>`,
  more: `<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.5" fill="currentColor" stroke="none"/></svg>`,
  bellOff: `<svg viewBox="0 0 24 24"><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
  bell: `<svg viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  pin: `<svg viewBox="0 0 24 24"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`,
  filter: `<svg viewBox="0 0 24 24"><line x1="4" y1="6" x2="20" y2="6"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="10" y1="18" x2="14" y2="18"/></svg>`,
  image: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
  smile: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`,
  send: `<svg viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`,
  reply: `<svg viewBox="0 0 24 24"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`,
  edit: `<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  copy: `<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  bookmark: `<svg viewBox="0 0 24 24"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`,
  flag: `<svg viewBox="0 0 24 24"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>`,
  trash: `<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
  archive: `<svg viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><line x1="10" y1="12" x2="14" y2="12"/></svg>`,
  mail: `<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/></svg>`,
  block: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><line x1="5.7" y1="5.7" x2="18.3" y2="18.3"/></svg>`,
  link: `<svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  anime: `<svg viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  user: `<svg viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
  lock: `<svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
  shield: `<svg viewBox="0 0 24 24"><path d="M12 2l7 4v6c0 5-3.5 9-7 10-3.5-1-7-5-7-10V6l7-4z"/><polyline points="9 12 11 14 15 10"/></svg>`
};

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function writeJsonStorage(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (_) {}
}

function formatClock(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatRelTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = Math.max(0, Date.now() - d.getTime());
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatDateChip(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (sameDay(d, now)) return 'Today';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function dateKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function formatLastSeen(presence) {
  if (!presence) return 'Offline';
  if (presence.is_online) return 'Online';
  if (presence.last_seen_at) return `Last seen ${formatRelTime(presence.last_seen_at)} ago`.replace('Now ago', 'just now');
  return 'Offline';
}

function isMutedNow(mutedUntil) {
  return Boolean(mutedUntil && new Date(mutedUntil).getTime() > Date.now());
}

export function createMessagesController(bridge) {
  const svc = createMessagesService(bridge);
  const e2eeWarnings = new Set(); // peerUserIds with detected identity key change
  const memoryDrafts = {}; // In-memory only for E2EE chats (no plaintext drafts in localStorage)

  function formatE2eeError(err) {
    const raw = String(err?.message || err || '').trim();
    if (/register_dm_device|upload_dm_prekeys|get_my_dm_devices|get_dm_peer_devices|claim_dm_prekey_bundle|send_dm_message_e2ee|edit_dm_message_e2ee|get_dm_envelopes|dm_devices|dm_prekeys|dm_message_envelopes|dm_key_backups|PGRST202|42883|42P01|schema cache/i.test(raw)) {
      return 'E2EE database setup is missing. Run supabase/migrations/20261232_dm_e2ee_signal_protocol.sql (after 20261230_direct_messaging_system.sql) in the Supabase SQL Editor.';
    }
    if (/yan_e2ee|vodozemac|fetch Wasm|WASM|WebAssembly|magic word|returned HTML/i.test(raw)) {
      return 'E2EE crypto module (/vendor/vodozemac/yan_e2ee.js and yan_e2ee_bg.wasm) failed to load. Redeploy those files with Content-Type: application/wasm.';
    }
    if (/IndexedDB/i.test(raw)) {
      return 'Browser key storage (IndexedDB) is blocked in this mode. Allow site storage and retry.';
    }
    return raw || 'End-to-end encryption is unavailable right now.';
  }

  function formatE2eeError(err) {
    const raw = String(err?.message || err || '').trim();
    if (/register_dm_device|upload_dm_prekeys|get_my_dm_devices|get_dm_peer_devices|claim_dm_prekey_bundle|send_dm_message_e2ee|edit_dm_message_e2ee|get_dm_envelopes|dm_devices|dm_prekeys|dm_message_envelopes|dm_key_backups|PGRST202|42883|42P01|schema cache/i.test(raw)) {
      return 'E2EE database setup is missing. Run supabase/migrations/20261232_dm_e2ee_signal_protocol.sql (after 20261230_direct_messaging_system.sql) in the Supabase SQL Editor.';
    }
    if (/yan_e2ee|vodozemac|fetch Wasm|WASM|WebAssembly|magic word|returned HTML/i.test(raw)) {
      return 'E2EE crypto module (/vendor/vodozemac/yan_e2ee.js and yan_e2ee_bg.wasm) failed to load. Redeploy those files with Content-Type: application/wasm.';
    }
    if (/IndexedDB/i.test(raw)) {
      return 'Browser key storage (IndexedDB) is blocked in this mode. Allow site storage and retry.';
    }
    return raw || 'End-to-end encryption is unavailable right now.';
  }

  let rootEl = null;
  let callbacks = {};
  let mounted = false;

  const e2ee = createDmE2eeEngine({
    api: svc,
    getUserId: () => bridge.getSession()?.userId || null,
    onIdentityKeyChanged: ({ peerUserId }) => {
      if (peerUserId) e2eeWarnings.add(peerUserId);
      if (mounted) {
        renderChatHeader();
        showLocalToast('Security code changed for this contact. Tap the lock icon to verify.');
      }
    },
    onStatusChange: () => {
      if (mounted && state?.activeConvId) renderChatHeader();
    }
  });

  const state = {
    tab: 'recent', // 'recent' | 'requests' | 'archived'
    inboxSearch: '',
    inboxLoading: false,
    inboxLoadedOnce: false,
    conversations: [],
    requests: [],
    totalUnread: 0,

    activeConvId: null,
    activeConv: null,
    messages: [],
    messagesLoading: false,
    hasMoreOlder: false,
    loadingOlder: false,
    myLastReadId: null,
    myLastReadAt: null,
    initialUnreadBoundaryId: null,
    peerLastReadId: null,
    peerLastReadAt: null,
    peerTyping: false,

    // In-chat search / filter
    chatSearchOpen: false,
    chatSearchQuery: '',
    filterPopOpen: false,
    mediaFilter: null, // 'image' | 'gif' | 'link' | 'anime' | 'pinned'
    fromUserId: null,
    pinCycleIdx: 0,

    // Composer
    replyTo: null,
    editingMsg: null,
    pendingUpload: null, // { file, previewUrl, progress, uploading, abort, storagePath, error }

    // Picker
    pickerOpen: false,
    pickerTab: 'emoji', // 'emoji' | 'gif'
    emojiFolders: [],
    emojiFoldersLoading: false,
    activeEmojiFolder: null,
    activeEmojiItems: [],
    activeEmojiItemsLoading: false,
    gifCategory: 'trending',
    gifQuery: '',
    gifItems: [],
    gifLoading: false,
    gifError: '',
    gifKeyPrompt: false,

    // Sheets / Modals
    sheet: null, // null | 'new' | 'msg' | 'chatOpts' | 'privacy' | 'reactors' | 'report'
    sheetMsgId: null,
    reportTarget: null, // { userId, messageId, label }
    userSearchQuery: '',
    userSearchResults: [],
    userSearchLoading: false,
    privacy: null,
    lightboxUrl: '',
    toastText: '',

    // Realtime & timers
    unreadInitialized: false
  };

  let drafts = readJsonStorage(DRAFTS_KEY, {});
  let gifRecents = readJsonStorage(GIF_RECENTS_KEY, []);
  let gifFavs = readJsonStorage(GIF_FAVS_KEY, []);
  let bookmarks = readJsonStorage(BOOKMARKS_KEY, []);
  const profileCache = new Map(); // userId -> { username, avatar_key, avatar_url, avatar_frame }
  const mediaUrlMap = new Map();  // storagePath -> signedUrl
  const seenNotifIds = new Set();

  // Single multiplexed WebSocket
  let ws = null;
  let wsRef = 1;
  let wsHeartbeat = null;
  let wsReconnectTimer = null;
  let wsReconnectAttempts = 0;
  let wsJoinedUserTopic = null;
  let wsJoinedTypingTopic = null;
  let peerTypingTimer = null;
  let lastTypingSentAt = 0;
  let inboxSearchTimer = null;
  let chatSearchTimer = null;
  let userSearchTimer = null;
  let gifSearchTimer = null;
  let gifCatsScrollLeft = 0;
  let emojiStdScrollLeft = 0;
  let emojiCharsScrollLeft = 0;
  let emojiBodyScrollTop = 0;
  let emojiSpySuppressUntil = 0;
  let lastDmCaret = null;
  let dmViewportCleanup = null;
  const emojiFolderItemsMap = new Map(); // folder_key -> items[]
  const emojiFolderLoadingSet = new Set();
  let toastTimer = null;
  let longPressTimer = null;
  let visibilityBound = null;
  let presenceTimer = null;

  const esc = (v) => bridge.escapeHtml(String(v ?? ''));
  const uid = () => bridge.getSession()?.userId || null;

  function showLocalToast(msg) {
    state.toastText = String(msg || '');
    if (toastTimer) clearTimeout(toastTimer);
    renderToast();
    toastTimer = setTimeout(() => {
      state.toastText = '';
      renderToast();
    }, 2400);
  }

  function rememberProfile(p) {
    if (!p?.id) return;
    profileCache.set(p.id, {
      id: p.id,
      username: p.username || 'Member',
      avatar_key: p.avatar_key || null,
      avatar_url: p.avatar_url || null,
      avatar_frame: p.avatar_frame || null,
      comment_decoration_id: p.comment_decoration_id || null
    });
  }

  function getPeerDisplayName(peer) {
    return peer?.username || profileCache.get(peer?.id)?.username || 'Member';
  }

  function renderAvatarHtml(peer, size = 50, showOnlineDot = false) {
    const name = getPeerDisplayName(peer);
    const initial = esc((name || '?').slice(0, 1).toUpperCase());
    let imgHtml = initial;
    if (typeof peer?.avatar_url === 'string' && isSafeHttpsUrl(peer.avatar_url)) {
      imgHtml = `<img class="au-msg-av-img" src="${esc(peer.avatar_url)}" alt="${esc(name)}" loading="lazy" />`;
    } else if (typeof bridge.renderAvatarCircle === 'function' && peer?.avatar_key) {
      const inner = bridge.renderAvatarCircle(peer.avatar_key, name, size, peer.avatar_url || '');
      return `<div class="au-msg-avatar" style="width:${size}px;height:${size}px;">${inner}${showOnlineDot && peer?.presence?.is_online ? '<span class="au-msg-dot"></span>' : ''}</div>`;
    }
    const dot = showOnlineDot && peer?.presence?.is_online ? '<span class="au-msg-dot"></span>' : '';
    return `<div class="au-msg-avatar" style="width:${size}px;height:${size}px;">${imgHtml}${dot}</div>`;
  }

  function previewTextForMessage(msg) {
    if (!msg) return 'Start a conversation';
    if (msg.deleted || msg.deleted_at) return 'Message unsent';
    if (Number(msg.encryption_version || 0) >= 1) {
      if (msg._decryptFailed) return 'Encrypted message (unable to decrypt)';
      const rawEnc = String(msg.content || '').trim();
      if (!rawEnc) return 'Encrypted message';
      if (/^\[emoji:[^\]]+\]$/.test(rawEnc)) return 'Sticker';
      return rawEnc.replace(/\[emoji:[^\]]+\]/g, '✨');
    }
    if (msg.message_type === 'image') return msg.content ? `📷 ${msg.content}` : '📷 Photo';
    if (msg.message_type === 'gif') return 'GIF';
    if (msg.message_type === 'anime') return '★ Shared an anime';
    const raw = String(msg.content || '').trim();
    if (!raw) return 'New message';
    if (/^\[emoji:[^\]]+\]$/.test(raw)) return 'Sticker';
    return raw.replace(/\[emoji:[^\]]+\]/g, '✨');
  }

  function formatRichContentHtml(rawText) {
    const trimmed = String(rawText || '').trim();
    // 1. Escape HTML FIRST — prevents any XSS from user input
    let html = esc(trimmed);

    // 2. Spoilers: ||text||
    html = html.replace(/\|\|([^|\n]{1,240})\|\|/g, (_, inner) =>
      `<span class="au-msg-spoiler" data-reveal-spoiler="1" role="button" tabindex="0">${inner}</span>`
    );

    // 3. Safe HTTP/HTTPS links only
    html = html.replace(/\b(https?:\/\/[^\s<>"']+)/gi, (match) => {
      const decoded = match.replace(/&amp;/g, '&');
      if (!isSafeHttpUrl(decoded)) return match;
      return `<a class="au-msg-link" href="${esc(decoded)}" target="_blank" rel="noopener noreferrer">${match}</a>`;
    });

    // 4. Custom emoji tokens [emoji:<id>] — NEVER expose raw Storage URLs
    const soloMatch = trimmed.match(/^\[emoji:([a-z0-9_.-]{1,80})\]$/i);
    html = html.replace(/\[emoji:([a-z0-9_.-]{1,80})\]/gi, (_, eidRaw) => {
      const eid = String(eidRaw || '').toLowerCase();
      const url = svc.resolveEmojiUrl(eid);
      const cls = soloMatch ? 'au-msg-inline-emoji solo' : 'au-msg-inline-emoji';
      if (url && isSafeHttpsUrl(url)) {
        return `<img class="${cls}" src="${esc(url)}" data-dm-emoji="${esc(eid)}" alt="emoji" loading="lazy" />`;
      }
      return `<span class="au-msg-inline-emoji ${soloMatch ? 'solo' : ''}" data-dm-emoji-slot="${esc(eid)}">✨</span>`;
    });

    return { html, isSoloCustomEmoji: Boolean(soloMatch) };
  }

  function emitUnread() {
    const reqCount = state.requests.length;
    const total = Math.max(0, Number(state.totalUnread || 0)) + reqCount;
    if (typeof callbacks.onUnreadChange === 'function') {
      callbacks.onUnreadChange(total);
    }
  }

  function maybeShowBrowserNotification({ title, body, convId, msgId }) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (msgId && seenNotifIds.has(msgId)) return;
    if (document.visibilityState === 'visible' && state.activeConvId === convId && mounted) return;
    const conv = state.conversations.find((c) => c.id === convId);
    if (conv && isMutedNow(conv.muted_until)) return;
    if (msgId) seenNotifIds.add(msgId);
    if (seenNotifIds.size > 200) {
      const first = seenNotifIds.values().next().value;
      if (first) seenNotifIds.delete(first);
    }
    try {
      const n = new Notification(title || 'Anime Universe', {
        body: body || 'New message',
        icon: '/icon-192.png',
        tag: `au-dm-${convId || 'msg'}`
      });
      n.onclick = () => {
        try { window.focus(); } catch (_) {}
        if (convId) openConversationById(convId);
        n.close();
      };
    } catch (_) {}
  }

  // -------------------------------------------------------------------------
  // INBOX LOADING & ACTIONS
  // -------------------------------------------------------------------------
  async function loadInbox(silent = false) {
    if (!uid()) {
      state.conversations = [];
      state.requests = [];
      state.totalUnread = 0;
      state.inboxLoadedOnce = true;
      emitUnread();
      if (mounted) renderInbox();
      return;
    }
    if (!silent) {
      state.inboxLoading = true;
      if (mounted) renderInbox();
    }
    try {
      const res = await svc.fetchInbox({
        includeArchived: state.tab === 'archived',
        search: state.inboxSearch.trim(),
        limit: 50
      });
      const convs = Array.isArray(res?.conversations) ? res.conversations : [];
      const reqs = Array.isArray(res?.requests) ? res.requests : [];
      convs.forEach((c) => rememberProfile(c.peer));
      reqs.forEach((r) => rememberProfile(r.peer));

      state.conversations = convs;
      state.requests = reqs;
      state.totalUnread = Math.max(0, Number(res?.total_unread || 0));
      state.inboxLoadedOnce = true;
      state.unreadInitialized = true;

      // Sync active conv metadata if open
      if (state.activeConvId) {
        const match =
          convs.find((c) => c.id === state.activeConvId) ||
          reqs.find((r) => r.id === state.activeConvId);
        if (match && state.activeConv) {
          state.activeConv = { ...state.activeConv, ...match };
        }
      }
      emitUnread();
    } catch (err) {
      if (!silent) showLocalToast(err?.message || 'Could not load messages.');
    } finally {
      state.inboxLoading = false;
      if (mounted) {
        renderInbox();
        if (state.activeConvId) renderChatHeader();
      }
    }
  }

  function filteredInboxConversations() {
    if (state.tab === 'archived') {
      return state.conversations.filter((c) => Boolean(c.archived_at));
    }
    return state.conversations.filter((c) => !c.archived_at);
  }

  // -------------------------------------------------------------------------
  // CONVERSATION & MESSAGES
  // -------------------------------------------------------------------------
  async function openConversation(convObj) {
    if (!convObj?.id || !uid()) return;
    rememberProfile(convObj.peer);
    leaveTypingTopic();
    state.activeConvId = convObj.id;
    state.activeConv = convObj;
    state.messages = [];
    state.hasMoreOlder = false;
    state.loadingOlder = false;
    state.replyTo = null;
    state.editingMsg = null;
    state.peerTyping = false;
    state.chatSearchOpen = false;
    state.chatSearchQuery = '';
    state.filterPopOpen = false;
    state.mediaFilter = null;
    state.fromUserId = null;
    state.pinCycleIdx = 0;
    state.pickerOpen = false;
    state.initialUnreadBoundaryId = null;
    clearPendingUpload();

    if (mounted) {
      renderChatOverlay();
      setTimeout(() => {
        const inp = rootEl?.querySelector('#au-msg-input');
        if (inp) inp.value = drafts[convObj.id] || '';
        autoSizeTextarea(inp);
      }, 30);
    }

    joinTypingTopic(convObj.id);
    await loadMessagesPage({ reset: true });
    // Hydrate emoji folder metadata lazily so custom emoji tokens resolve
    if (state.emojiFolders.length === 0) {
      svc.loadEmojiCharacterFolders(false).then((folders) => {
        state.emojiFolders = folders;
        if (mounted && state.activeConvId === convObj.id) hydrateCustomEmojiSlots();
      }).catch(() => {});
    }
  }

  async function openConversationById(convId) {
    if (!convId) return;
    const found =
      state.conversations.find((c) => c.id === convId) ||
      state.requests.find((r) => r.id === convId);
    if (found) {
      await openConversation(found);
      return;
    }
    await loadInbox(true);
    const refreshed =
      state.conversations.find((c) => c.id === convId) ||
      state.requests.find((r) => r.id === convId);
    if (refreshed) await openConversation(refreshed);
  }

  async function startDmWithUser(targetUserId, profileHint = null) {
    if (!targetUserId) return;
    if (!uid()) {
      showLocalToast('Sign in to send direct messages.');
      return;
    }
    if (profileHint) rememberProfile(profileHint);
    try {
      const res = await svc.openOrCreateDm(targetUserId);
      const conv = res?.conversation;
      if (!conv?.id) throw new Error('Could not open conversation.');
      closeSheet();
      await openConversation(conv);
      loadInbox(true);
    } catch (err) {
      const raw = String(err?.message || '');
      if (/open_or_create_dm|does not exist|schema cache|404/i.test(raw)) {
        showLocalToast('DM backend is not set up yet. Run the DM SQL migration in Supabase.');
      } else {
        showLocalToast(raw || 'Unable to start conversation.');
      }
    }
  }

  async function openDmWithUser(target) {
    const id = typeof target === 'string' ? target : target?.id;
    if (!id) return;
    if (target && typeof target === 'object') rememberProfile(target);
    await startDmWithUser(id, typeof target === 'object' ? target : null);
  }

  function syncOverlayLayer() {
    const appEl = rootEl?.querySelector('.au-msg-app');
    const dmOpen = Boolean(mounted && state.activeConvId);
    if (appEl) {
      appEl.classList.toggle('has-overlay', Boolean(state.activeConvId || state.sheet));
    }
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('au-dm-chat-open', dmOpen);
      document.body.classList.toggle('au-dm-chat-open', dmOpen);
    }
  }

  function cleanupDmViewportSync() {
    if (dmViewportCleanup) {
      dmViewportCleanup();
      dmViewportCleanup = null;
    }
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('au-dm-keyboard-open');
      document.body.classList.remove('au-dm-keyboard-open');
    }
    const chatEl = rootEl?.querySelector('#au-msg-chat-pane');
    if (chatEl) {
      chatEl.classList.remove('is-kb-open');
      chatEl.style.top = '';
      chatEl.style.left = '';
      chatEl.style.width = '';
      chatEl.style.height = '';
      chatEl.style.right = '';
      chatEl.style.bottom = '';
      chatEl.style.transform = '';
    }
  }

  function closeConversation() {
    cleanupDmViewportSync();
    leaveTypingTopic();
    lastDmCaret = null;
    state.activeConvId = null;
    state.activeConv = null;
    state.messages = [];
    state.pickerOpen = false;
    state.chatSearchOpen = false;
    state.filterPopOpen = false;
    state.replyTo = null;
    state.editingMsg = null;
    clearPendingUpload();
    if (mounted) {
      const chatEl = rootEl?.querySelector('.au-msg-chat');
      if (chatEl) chatEl.classList.remove('open');
      syncOverlayLayer();
      loadInbox(true);
    }
  }

  async function loadMessagesPage({ reset = false } = {}) {
    const convId = state.activeConvId;
    if (!convId) return;
    if (reset) {
      state.messagesLoading = true;
      if (mounted) renderMessagesList();
    } else {
      if (state.loadingOlder || !state.hasMoreOlder) return;
      state.loadingOlder = true;
      if (mounted) renderMessagesList();
    }

    const oldest = !reset && state.messages.length > 0 ? state.messages[0] : null;
    try {
      const res = await svc.fetchMessages({
        conversationId: convId,
        limit: 40,
        beforeCreatedAt: oldest?.created_at || null,
        beforeId: oldest?.id || null,
        search: state.chatSearchQuery.trim(),
        mediaFilter: state.mediaFilter,
        fromUserId: state.fromUserId
      });
      if (state.activeConvId !== convId) return;

      const list = Array.isArray(res?.messages) ? res.messages : [];
      // Decrypt any E2EE rows locally using device IndexedDB keys & vodozemac WASM
      await hydrateEncryptedMessages(convId, list);
      // Local private search over decrypted E2EE cache when searching in-conversation
      const q = state.chatSearchQuery.trim();
      let filteredList = list;
      if (q) {
        const localHits = await e2ee.searchLocalMessages(convId, q).catch(() => new Set());
        if (localHits.size > 0) {
          const seenIds = new Set(list.map((m) => m.id));
          const missingHits = [...localHits].filter((id) => !seenIds.has(id));
          if (missingHits.length > 0) {
            const fullRes = await svc.fetchMessages({
              conversationId: convId,
              limit: 80,
              search: '',
              mediaFilter: state.mediaFilter,
              fromUserId: state.fromUserId
            });
            const allRows = Array.isArray(fullRes?.messages) ? fullRes.messages : [];
            await hydrateEncryptedMessages(convId, allRows);
            const combinedMap = new Map();
            for (const m of list) combinedMap.set(m.id, m);
            for (const m of allRows) {
              if (localHits.has(m.id) && !combinedMap.has(m.id)) combinedMap.set(m.id, m);
            }
            filteredList = [...combinedMap.values()].sort(
              (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
            );
          } else {
            filteredList = list.filter(
              (m) => Number(m.encryption_version || 0) === 0 || localHits.has(m.id)
            );
          }
        }
      }
      state.hasMoreOlder = Boolean(res?.has_more);
      state.myLastReadId = res?.my_last_read_message_id || null;
      state.myLastReadAt = res?.my_last_read_at || null;
      state.peerLastReadId = res?.peer_last_read_message_id || null;
      state.peerLastReadAt = res?.peer_last_read_at || null;
      if (state.activeConv && res?.peer_presence) {
        state.activeConv.peer = { ...state.activeConv.peer, presence: res.peer_presence };
      }
      if (state.activeConv && res?.conversation_status) {
        state.activeConv.status = res.conversation_status;
        state.activeConv.requested_by = res.requested_by ?? state.activeConv.requested_by;
      }

      if (reset) {
        // Determine unread divider boundary on open
        const myReadMs = state.myLastReadAt ? new Date(state.myLastReadAt).getTime() : 0;
        if (myReadMs > 0 && !state.chatSearchQuery && !state.mediaFilter) {
          const firstUnread = filteredList.find(
            (m) => m.sender_id !== uid() && !m.deleted_at && new Date(m.created_at).getTime() > myReadMs
          );
          state.initialUnreadBoundaryId = firstUnread?.id || null;
        }
        state.messages = filteredList;
        if (mounted) {
          renderChatHeader();
          renderPinnedBar();
          renderRequestBanner();
          renderMessagesList();
          scrollToBottom(false);
        }
        // Mark read if active & unfiltered & active status
        if (!state.chatSearchQuery && !state.mediaFilter && list.length > 0 && state.activeConv?.status === 'active') {
          const latest = list[list.length - 1];
          svc.markRead(convId, latest.id).then(() => {
            const c = state.conversations.find((x) => x.id === convId);
            if (c) {
              c.unread_count = 0;
              c.manual_unread = false;
              state.totalUnread = state.conversations.reduce((sum, x) => sum + (isMutedNow(x.muted_until) ? 0 : Math.max(Number(x.unread_count || 0), x.manual_unread ? 1 : 0)), 0);
              emitUnread();
            }
          }).catch(() => {});
        }
      } else {
        const scroller = rootEl?.querySelector('.au-msg-messages');
        const prevHeight = scroller ? scroller.scrollHeight : 0;
        const existingIds = new Set(state.messages.map((m) => m.id));
        const prepended = list.filter((m) => !existingIds.has(m.id));
        state.messages = [...prepended, ...state.messages];
        if (mounted) {
          renderMessagesList();
          if (scroller) {
            scroller.scrollTop = scroller.scrollHeight - prevHeight;
          }
        }
      }
      resolveVisibleMediaUrls();
    } catch (err) {
      showLocalToast(err?.message || 'Could not load messages.');
    } finally {
      state.messagesLoading = false;
      state.loadingOlder = false;
      if (mounted && state.activeConvId === convId) renderMessagesList();
    }
  }

  async function hydrateEncryptedMessages(convId, list) {
    const encRows = (list || []).filter((m) => m && Number(m.encryption_version || 0) >= 1 && !m.deleted_at);
    if (!encRows.length) return;

    let myDev = e2ee.getCurrentDevice();
    if (!myDev?.id) {
      try { myDev = await e2ee.ensureReady(); } catch (_) { myDev = null; }
    }

    const needFetchIds = [];
    for (const m of encRows) {
      const cached = await e2ee.getCachedDecrypted(m.id).catch(() => null);
      if (cached?.payload) {
        applyDecryptedPayloadToMsg(m, cached.payload, cached.revision || 0);
      } else {
        needFetchIds.push(m.id);
      }
    }

    if (needFetchIds.length && myDev?.id) {
      try {
        const envRes = await svc.fetchEnvelopes({
          conversationId: convId,
          deviceRowId: myDev.id,
          messageIds: needFetchIds
        });
        const envByMsg = new Map();
        for (const e of envRes?.envelopes || []) envByMsg.set(e.message_id, e);
        for (const m of encRows) {
          if (m._decrypted) continue;
          const env = envByMsg.get(m.id);
          if (!env) {
            m._encrypted = true;
            m._decryptFailed = true;
            m._decryptError = 'Encrypted for another device.';
            continue;
          }
          const dec = await e2ee.decryptEnvelope(env);
          if (dec.ok && dec.payload) {
            applyDecryptedPayloadToMsg(m, dec.payload, Number(env.revision || 0));
          } else {
            m._encrypted = true;
            m._decryptFailed = true;
            m._decryptError = dec.error || 'Unable to decrypt on this device.';
          }
        }
      } catch (_) {
        for (const m of encRows) {
          if (!m._decrypted) {
            m._encrypted = true;
            m._decryptFailed = true;
            m._decryptError = 'Unable to load encrypted payload.';
          }
        }
      }
    }

    // Hydrate reply_to snippets strictly from local decrypted payloads
    const byId = new Map((list || []).map((m) => [m.id, m]));
    for (const m of encRows) {
      if (m.reply_to && Number(m.reply_to.encryption_version || 0) >= 1 && !m.reply_to.content) {
        const orig = byId.get(m.reply_to.id);
        if (orig?._decrypted && orig.content) {
          m.reply_to = { ...m.reply_to, content: String(orig.content).slice(0, 90) };
        } else if (m._replyDecrypted?.text) {
          m.reply_to = { ...m.reply_to, content: String(m._replyDecrypted.text).slice(0, 90) };
        }
      }
    }
  }

  function applyDecryptedPayloadToMsg(m, payload, revision = 0) {
    m._encrypted = true;
    m._decrypted = true;
    m._decryptFailed = false;
    m._decryptError = '';
    m._revision = revision;
    m.content = String(payload?.text || '');
    if (payload?.type === 'emoji' || payload?.type === 'text') {
      m.message_type = payload.type;
    }
    if (payload?.replyTo) {
      m._replyDecrypted = payload.replyTo;
      if (m.reply_to) {
        m.reply_to = { ...m.reply_to, content: String(payload.replyTo.text || '').slice(0, 90) };
      }
    }
  }

  function mergeIncomingMessage(msg) {
    if (!msg?.id) return;
    const incomingNonce = msg._nonce || msg.client_nonce || null;
    const idx = state.messages.findIndex((m) => m.id === msg.id || (incomingNonce && m._nonce && m._nonce === incomingNonce));
    if (idx >= 0) {
      const prev = state.messages[idx];
      // Preserve locally decrypted plaintext if server echoes empty ciphertext row
      const merged = { ...prev, ...msg, _pending: false, _failed: false };
      if (Number(msg.encryption_version || 0) >= 1 && !msg.content && prev._decrypted && !msg.deleted_at) {
        merged.content = prev.content;
        merged._decrypted = true;
        merged._encrypted = true;
      }
      state.messages[idx] = merged;
    } else {
      state.messages.push(msg);
      state.messages.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    }
  }

  async function resolveVisibleMediaUrls() {
    const imgs = state.messages.filter((m) => m.message_type === 'image' && m.media_path && !m.deleted_at && !mediaUrlMap.has(m.media_path));
    if (!imgs.length) return;
    for (const m of imgs) {
      try {
        const url = await svc.resolveDmMediaUrl(m.media_path);
        if (url) {
          mediaUrlMap.set(m.media_path, url);
          const el = rootEl?.querySelector(`img[data-dm-media-path="${CSS.escape(m.media_path)}"]`);
          if (el) el.src = url;
        }
      } catch (_) {}
    }
  }

  function hydrateCustomEmojiSlots() {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-dm-emoji-slot]').forEach((node) => {
      const eid = node.getAttribute('data-dm-emoji-slot');
      const url = svc.resolveEmojiUrl(eid);
      if (url && isSafeHttpsUrl(url)) {
        const img = document.createElement('img');
        img.className = node.className;
        img.src = url;
        img.alt = 'emoji';
        img.loading = 'lazy';
        img.setAttribute('data-dm-emoji', eid);
        node.replaceWith(img);
      }
    });
  }

  // -------------------------------------------------------------------------
  // SENDING / EDITING / RETRYING / DELETING / REACTING / PINNING
  // -------------------------------------------------------------------------
  async function handleSend() {
    const convId = state.activeConvId;
    if (!convId || !uid()) return;

    const inp = rootEl?.querySelector('#au-msg-input');
    const text = String(inp?.value || '').trim();

    // Edit mode
    if (state.editingMsg) {
      if (!text) return;
      const targetId = state.editingMsg.id;
      const targetMsg = state.editingMsg;
      try {
        if (Number(targetMsg.encryption_version || 0) >= 1) {
          const peerId = state.activeConv?.peer?.id;
          const enc = await e2ee.encryptMessage({
            conversationId: convId,
            peerUserId: peerId,
            text,
            messageType: targetMsg.message_type === 'emoji' ? 'emoji' : 'text',
            replyTo: targetMsg._replyDecrypted || targetMsg.reply_to || null
          });
          if (!enc.encrypted) {
            throw new Error('Recipient has no active encrypted device.');
          }
          const res = await svc.editEncryptedMessage({
            messageId: targetId,
            senderDeviceRowId: enc.senderDeviceRowId,
            envelopes: enc.envelopes
          });
          const nextRev = Number(targetMsg._revision || 0) + 1;
          await e2ee.cacheOwnSentMessage({
            conversationId: convId,
            messageId: targetId,
            payload: enc.localPayload,
            revision: nextRev
          });
          const m = state.messages.find((x) => x.id === targetId);
          if (m) {
            applyDecryptedPayloadToMsg(m, enc.localPayload, nextRev);
            m.edited_at = res?.edited_at || new Date().toISOString();
          }
        } else {
          const res = await svc.editMessage(targetId, text);
          const m = state.messages.find((x) => x.id === targetId);
          if (m) {
            m.content = res?.content ?? text;
            m.edited_at = res?.edited_at || new Date().toISOString();
          }
        }
        state.editingMsg = null;
        if (inp) inp.value = '';
        delete drafts[convId];
        delete memoryDrafts[convId];
        writeJsonStorage(DRAFTS_KEY, drafts);
        autoSizeTextarea(inp);
        renderComposerBar();
        renderMessagesList();
      } catch (err) {
        showLocalToast(err?.message || 'Could not edit message.');
      }
      return;
    }

    // Pending image upload mode
    if (state.pendingUpload) {
      if (state.pendingUpload.uploading) {
        showLocalToast('Wait for image upload to finish.');
        return;
      }
      if (!state.pendingUpload.storagePath) {
        showLocalToast(state.pendingUpload.error || 'Image upload failed.');
        return;
      }
      const mediaPath = state.pendingUpload.storagePath;
      clearPendingUpload();
      if (inp) inp.value = '';
      delete drafts[convId];
      writeJsonStorage(DRAFTS_KEY, drafts);
      autoSizeTextarea(inp);
      await dispatchSend({ conversationId: convId, messageType: 'image', content: text, mediaPath });
      return;
    }

    if (!text) return;
    if (inp) inp.value = '';
    delete drafts[convId];
    delete memoryDrafts[convId];
    writeJsonStorage(DRAFTS_KEY, drafts);
    autoSizeTextarea(inp);
    const isSoloCustom = /^\[emoji:[a-z0-9_.-]{1,80}\]$/i.test(text);
    await dispatchSend({
      conversationId: convId,
      messageType: isSoloCustom ? 'emoji' : 'text',
      content: text
    });
  }

  async function dispatchSend({ conversationId, messageType = 'text', content = '', mediaPath = null, animeId = null, existingNonce = null }) {
    const nonce = existingNonce || makeClientNonce();
    const isTextLike = (messageType === 'text' || messageType === 'emoji') && !mediaPath && !animeId;
    const peerId = state.activeConv?.peer?.id;
    const replySnapshot = state.replyTo
      ? {
          id: state.replyTo.id,
          sender_id: state.replyTo.sender_id,
          message_type: state.replyTo.message_type,
          content: String(state.replyTo.content || '').slice(0, 90),
          deleted: Boolean(state.replyTo.deleted_at)
        }
      : null;
    const replyToId = state.replyTo?.id || null;
    state.replyTo = null;
    renderComposerBar();

    const tempId = `temp_${nonce}`;
    const optimistic = {
      id: tempId,
      conversation_id: conversationId,
      sender_id: uid(),
      message_type: messageType,
      content,
      media_path: mediaPath,
      anime_id: animeId,
      reply_to_id: replyToId,
      reply_to: replySnapshot,
      created_at: new Date().toISOString(),
      reactions: [],
      encryption_version: isTextLike ? E2EE_VERSION : 0,
      protocol: isTextLike ? E2EE_PROTOCOL : null,
      _encrypted: isTextLike,
      _decrypted: isTextLike,
      _pending: true,
      _failed: false,
      _nonce: nonce
    };
    if (!existingNonce) {
      state.messages.push(optimistic);
    } else {
      const f = state.messages.find((x) => x._nonce === existingNonce);
      if (f) { f._pending = true; f._failed = false; }
    }
    if (mounted) {
      renderMessagesList();
      scrollToBottom(true);
    }

    try {
      let real = null;
      if (isTextLike && peerId) {
        // Genuine Signal/Olm Double Ratchet E2EE — zero plaintext leaves the browser!
        const enc = await e2ee.encryptMessage({
          conversationId,
          peerUserId: peerId,
          text: content,
          messageType,
          replyTo: replySnapshot
        });
        if (!enc.encrypted) {
          throw new Error('End-to-end encryption is not active on the recipient’s device yet.');
        }
        if (enc.keyChangeWarning) {
          showLocalToast('Warning: recipient security code changed. Tap the lock icon to verify.');
        }
        const res = await svc.sendEncryptedMessage({
          conversationId,
          senderDeviceRowId: enc.senderDeviceRowId,
          envelopes: enc.envelopes,
          replyToId,
          clientNonce: nonce
        });
        real = res?.message;
        if (real?.id) {
          await e2ee.cacheOwnSentMessage({
            conversationId,
            messageId: real.id,
            payload: enc.localPayload,
            revision: 0
          });
          real.content = enc.localPayload.text;
          real._encrypted = true;
          real._decrypted = true;
          real._replyDecrypted = enc.localPayload.replyTo;
        }
      } else {
        // Excluded media/GIF/anime types remain on existing non-E2EE path
        const res = await svc.sendMessage({
          conversationId,
          messageType,
          content,
          mediaPath,
          animeId,
          replyToId,
          clientNonce: nonce
        });
        real = res?.message;
      }

      if (real?.id) {
        const idx = state.messages.findIndex((m) => m._nonce === nonce || m.id === tempId || m.id === real.id);
        const merged = { ...real, reply_to: real.reply_to || replySnapshot, reactions: real.reactions || [], _pending: false, _failed: false };
        if (idx >= 0) state.messages[idx] = merged;
        else state.messages.push(merged);
        if (mounted && state.activeConvId === conversationId) {
          renderMessagesList();
          resolveVisibleMediaUrls();
        }
        loadInbox(true);
      }
    } catch (err) {
      const idx = state.messages.findIndex((m) => m._nonce === nonce || m.id === tempId);
      if (idx >= 0) {
        state.messages[idx]._pending = false;
        state.messages[idx]._failed = true;
      }
      if (mounted) renderMessagesList();
      showLocalToast(isTextLike ? formatE2eeError(err) : (err?.message || 'Message failed to send.'));
    }
  }

  async function retryFailedMessage(tempId) {
    const m = state.messages.find((x) => x.id === tempId && x._failed);
    if (!m) return;
    await dispatchSend({
      conversationId: m.conversation_id,
      messageType: m.message_type,
      content: m.content,
      mediaPath: m.media_path,
      animeId: m.anime_id,
      existingNonce: m._nonce
    });
  }

  async function handleReactionToggle(messageId, emoji) {
    if (!messageId || !emoji) return;
    try {
      const res = await svc.toggleReaction(messageId, emoji);
      const m = state.messages.find((x) => x.id === messageId);
      if (m && Array.isArray(res?.reactions)) {
        m.reactions = res.reactions;
        if (mounted) renderMessagesList();
      }
    } catch (err) {
      showLocalToast(err?.message || 'Could not update reaction.');
    }
  }

  async function handleDeleteMessage(messageId) {
    try {
      await svc.deleteMessage(messageId);
      await e2ee.deleteCachedDecrypted(messageId).catch(() => {});
      const m = state.messages.find((x) => x.id === messageId);
      if (m) {
        m.deleted_at = new Date().toISOString();
        m.content = '';
        m.media_path = null;
        m.pinned_at = null;
      }
      if (mounted) {
        renderMessagesList();
        renderPinnedBar();
      }
      showLocalToast('Message unsent');
      loadInbox(true);
    } catch (err) {
      showLocalToast(err?.message || 'Could not unsend message.');
    }
  }

  async function handleTogglePin(messageId) {
    try {
      const res = await svc.togglePin(messageId);
      const m = state.messages.find((x) => x.id === messageId);
      if (m) m.pinned_at = res?.pinned ? res.pinned_at || new Date().toISOString() : null;
      if (mounted) {
        renderPinnedBar();
        renderMessagesList();
      }
      showLocalToast(res?.pinned ? 'Message pinned' : 'Message unpinned');
    } catch (err) {
      showLocalToast(err?.message || 'Could not update pin.');
    }
  }

  async function handleRespondRequest(convId, action) {
    try {
      await svc.respondRequest(convId, action);
      if (action === 'accept') {
        showLocalToast('Request accepted');
        await loadInbox(true);
        if (state.activeConvId === convId) {
          if (state.activeConv) state.activeConv.status = 'active';
          renderRequestBanner();
          renderChatHeader();
        }
      } else {
        showLocalToast(action === 'ignore' ? 'Request ignored' : 'Request declined');
        if (state.activeConvId === convId) closeConversation();
        await loadInbox(true);
      }
    } catch (err) {
      showLocalToast(err?.message || 'Action failed.');
    }
  }

  // -------------------------------------------------------------------------
  // IMAGE UPLOAD
  // -------------------------------------------------------------------------
  function clearPendingUpload() {
    if (state.pendingUpload) {
      if (state.pendingUpload.abort) {
        try { state.pendingUpload.abort(); } catch (_) {}
      }
      if (state.pendingUpload.previewUrl) {
        try { URL.revokeObjectURL(state.pendingUpload.previewUrl); } catch (_) {}
      }
      state.pendingUpload = null;
      if (mounted) renderComposerBar();
    }
  }

  function handleFileSelected(file) {
    if (!file || !state.activeConvId) return;
    const err = svc.validateImageFile(file);
    if (err) {
      showLocalToast(err);
      return;
    }
    clearPendingUpload();
    const previewUrl = URL.createObjectURL(file);
    const { promise, abort } = svc.uploadDmImage({
      conversationId: state.activeConvId,
      file,
      onProgress: (pct) => {
        if (state.pendingUpload) {
          state.pendingUpload.progress = pct;
          const bar = rootEl?.querySelector('.au-msg-upload-bar > span');
          if (bar) bar.style.width = `${pct}%`;
        }
      }
    });
    state.pendingUpload = { file, previewUrl, progress: 5, uploading: true, abort, storagePath: null, error: '' };
    renderComposerBar();
    promise
      .then(({ storagePath }) => {
        if (!state.pendingUpload || state.pendingUpload.previewUrl !== previewUrl) return;
        state.pendingUpload.uploading = false;
        state.pendingUpload.progress = 100;
        state.pendingUpload.storagePath = storagePath;
        renderComposerBar();
      })
      .catch((uploadErr) => {
        if (!state.pendingUpload || state.pendingUpload.previewUrl !== previewUrl) return;
        state.pendingUpload.uploading = false;
        state.pendingUpload.error = uploadErr?.message || 'Upload failed.';
        renderComposerBar();
        showLocalToast(state.pendingUpload.error);
      });
  }

  // -------------------------------------------------------------------------
  // EMOJI CHARACTER FOLDERS & LIVE GIF PICKER
  // -------------------------------------------------------------------------
  function formatFolderLabel(folder, idx) {
    const raw = String(folder?.storage_prefix || folder?.rep_path || '').trim();
    const parts = raw.split('/').map((s) => s.trim()).filter(Boolean);
    let candidate = '';
    if (parts.length >= 2) {
      const parent = parts[parts.length - 2];
      if (parent && parent.toLowerCase() !== 'emoji' && parent.toLowerCase() !== 'emojis') {
        candidate = parent;
      }
    }
    if (!candidate) return `Set ${idx + 1}`;
    try { candidate = decodeURIComponent(candidate); } catch (_) {}
    const cleaned = candidate.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return `Set ${idx + 1}`;
    return cleaned.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 24);
  }

  async function ensureEmojiFoldersLoaded() {
    if (state.emojiFolders.length > 0 || state.emojiFoldersLoading) {
      if (state.emojiFolders.length > 0) loadAllEmojiFolderItems();
      return;
    }
    state.emojiFoldersLoading = true;
    renderPickerBody();
    try {
      state.emojiFolders = await svc.loadEmojiCharacterFolders(false);
    } catch (_) {
      state.emojiFolders = [];
    } finally {
      state.emojiFoldersLoading = false;
      if (state.pickerOpen && state.pickerTab === 'emoji') {
        renderPickerBody();
        if (state.emojiFolders.length > 0) loadAllEmojiFolderItems();
      }
    }
  }

  async function loadAllEmojiFolderItems() {
    const missing = (state.emojiFolders || []).filter(
      (f) => f?.folder_key && !emojiFolderItemsMap.has(f.folder_key) && !emojiFolderLoadingSet.has(f.folder_key)
    );
    if (!missing.length) return;
    missing.forEach((f) => emojiFolderLoadingSet.add(f.folder_key));
    if (state.pickerOpen && state.pickerTab === 'emoji') renderPickerBody();
    await Promise.allSettled(
      missing.map(async (folder) => {
        try {
          const items = await svc.loadEmojiFolderItems(folder, false);
          emojiFolderItemsMap.set(folder.folder_key, Array.isArray(items) ? items : []);
        } catch (_) {
          emojiFolderItemsMap.set(folder.folder_key, []);
        } finally {
          emojiFolderLoadingSet.delete(folder.folder_key);
        }
      })
    );
    if (state.pickerOpen && state.pickerTab === 'emoji') renderPickerBody();
  }

  function isMobileLikeViewport() {
    return (window.innerWidth || 0) <= 768 || Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  }

  function insertTextAtCursor(token) {
    const inp = rootEl?.querySelector('#au-msg-input');
    if (!inp) return;
    const isFocused = document.activeElement === inp;
    const fallbackPos = typeof lastDmCaret === 'number'
      ? Math.min(Math.max(0, lastDmCaret), inp.value.length)
      : inp.value.length;
    const start = isFocused ? (inp.selectionStart ?? inp.value.length) : fallbackPos;
    const end = isFocused ? (inp.selectionEnd ?? inp.value.length) : fallbackPos;
    const before = inp.value.slice(0, start);
    const after = inp.value.slice(end);
    const padBefore = before && !/\s$/.test(before) && token.startsWith('[emoji:') ? ' ' : '';
    const padAfter = after && !/^\s/.test(after) && token.startsWith('[emoji:') ? ' ' : '';
    inp.value = `${before}${padBefore}${token}${padAfter}${after}`;
    const nextPos = (before + padBefore + token + padAfter).length;
    lastDmCaret = nextPos;
    // Never force-focus the textarea on mobile while the emoji picker is open,
    // otherwise the soft keyboard fights the picker and glitches the viewport.
    if (!(state.pickerOpen && isMobileLikeViewport())) {
      inp.focus();
      try { inp.setSelectionRange(nextPos, nextPos); } catch (_) {}
    }
    if (state.activeConvId) {
      if (inp.value) memoryDrafts[state.activeConvId] = inp.value;
      else delete memoryDrafts[state.activeConvId];
      if (drafts[state.activeConvId]) {
        delete drafts[state.activeConvId];
        writeJsonStorage(DRAFTS_KEY, drafts);
      }
    }
    autoSizeTextarea(inp);
  }

  function getGiphyKey() {
    try { return String(localStorage.getItem(GIF_KEY_STORAGE) || '').trim(); } catch (_) { return ''; }
  }

  async function loadGifs() {
    if (state.gifCategory === 'favorites') {
      state.gifItems = gifFavs;
      state.gifLoading = false;
      state.gifError = gifFavs.length ? '' : 'No favorite GIFs yet. Tap ★ on any GIF to save it.';
      renderPickerBody();
      return;
    }
    if (state.gifCategory === 'recent') {
      state.gifItems = gifRecents;
      state.gifLoading = false;
      state.gifError = gifRecents.length ? '' : 'Your recently sent GIFs will appear here.';
      renderPickerBody();
      return;
    }
    const key = getGiphyKey();
    if (!key) {
      state.gifItems = [];
      state.gifLoading = false;
      state.gifKeyPrompt = true;
      state.gifError = '';
      renderPickerBody();
      return;
    }
    state.gifKeyPrompt = false;
    state.gifLoading = true;
    state.gifError = '';
    renderPickerBody();

    const catObj = GIF_CATEGORIES.find((c) => c.id === state.gifCategory);
    const q = state.gifQuery.trim() || catObj?.q || '';
    const endpoint = q
      ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&limit=24&rating=pg-13`
      : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(key)}&limit=24&rating=pg-13`;

    try {
      const res = await fetch(endpoint);
      if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'Invalid GIPHY API key.' : `GIF error (${res.status})`);
      const data = await res.json();
      const rows = Array.isArray(data?.data) ? data.data : [];
      state.gifItems = rows
        .map((g) => ({
          id: String(g.id || ''),
          url: String(g.images?.fixed_height?.url || g.images?.original?.url || ''),
          preview: String(g.images?.fixed_height_small?.url || g.images?.fixed_height?.url || ''),
          title: String(g.title || 'GIF')
        }))
        .filter((g) => g.id && isSafeHttpsUrl(g.url) && isSafeHttpsUrl(g.preview));
      if (!state.gifItems.length) state.gifError = 'No GIFs found.';
    } catch (err) {
      state.gifItems = [];
      state.gifError = err?.message || 'Could not load GIFs.';
    } finally {
      state.gifLoading = false;
      if (state.pickerOpen && state.pickerTab === 'gif') renderPickerBody();
    }
  }

  function sendGifItem(gif) {
    if (!gif || !isSafeHttpsUrl(gif.url) || !state.activeConvId) return;
    gifRecents = [gif, ...gifRecents.filter((g) => g.id !== gif.id)].slice(0, 20);
    writeJsonStorage(GIF_RECENTS_KEY, gifRecents);
    state.pickerOpen = false;
    renderPicker();
    dispatchSend({ conversationId: state.activeConvId, messageType: 'gif', content: '', mediaPath: gif.url });
  }

  function toggleGifFav(gif) {
    if (!gif?.id) return;
    if (gifFavs.some((g) => g.id === gif.id)) {
      gifFavs = gifFavs.filter((g) => g.id !== gif.id);
    } else {
      gifFavs = [gif, ...gifFavs].slice(0, 40);
    }
    writeJsonStorage(GIF_FAVS_KEY, gifFavs);
    const savedEl = rootEl?.querySelector('#au-msg-gif-foot-count');
    if (savedEl) savedEl.textContent = `${gifFavs.length} saved`;
    renderPickerBody();
  }

  // -------------------------------------------------------------------------
  // SINGLE MULTIPLEXED SUPABASE REALTIME WEBSOCKET
  // -------------------------------------------------------------------------
  function disconnectRealtime() {
    if (wsHeartbeat) { clearInterval(wsHeartbeat); wsHeartbeat = null; }
    if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
    if (presenceTimer) { clearInterval(presenceTimer); presenceTimer = null; }
    if (peerTypingTimer) { clearTimeout(peerTypingTimer); peerTypingTimer = null; }
    wsJoinedUserTopic = null;
    wsJoinedTypingTopic = null;
    if (ws) {
      try { ws.onclose = null; ws.close(); } catch (_) {}
      ws = null;
    }
  }

  function sendTypingBroadcast() {
    const convId = state.activeConvId;
    if (!ws || ws.readyState !== 1 || !convId || !wsJoinedTypingTopic) return;
    if (state.privacy && state.privacy.show_typing_indicator === false) return;
    const now = Date.now();
    if (now - lastTypingSentAt < 1800) return;
    lastTypingSentAt = now;
    try {
      ws.send(JSON.stringify({
        topic: wsJoinedTypingTopic,
        event: 'broadcast',
        payload: { event: 'typing', payload: { user_id: uid(), conv_id: convId } },
        ref: String(wsRef++)
      }));
    } catch (_) {}
  }

  function joinTypingTopic(convId) {
    if (!convId || !ws || ws.readyState !== 1) return;
    const topic = `realtime:dm_typing:${convId}`;
    if (wsJoinedTypingTopic === topic) return;
    leaveTypingTopic();
    wsJoinedTypingTopic = topic;
    try {
      ws.send(JSON.stringify({
        topic,
        event: 'phx_join',
        payload: {
          config: { broadcast: { self: false } },
          access_token: bridge.getSession()?.accessToken || ''
        },
        ref: String(wsRef++)
      }));
    } catch (_) {}
  }

  function leaveTypingTopic() {
    if (!wsJoinedTypingTopic) return;
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({ topic: wsJoinedTypingTopic, event: 'phx_leave', payload: {}, ref: String(wsRef++) }));
      } catch (_) {}
    }
    wsJoinedTypingTopic = null;
  }

  function ensureRealtimeConnected() {
    const myId = uid();
    const token = bridge.getSession()?.accessToken;
    if (!myId || !token) {
      disconnectRealtime();
      return;
    }
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;

    const base = bridge.getVaultBaseUrl();
    const pubKey = bridge.getVaultPublicKey();
    if (!base?.startsWith('http')) return;

    const wsUrl = `${base.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(pubKey)}&vsn=1.0.0`;
    try {
      const socket = new WebSocket(wsUrl);
      ws = socket;
      const userTopic = `realtime:public:dm_user:${myId}`;
      let lastToken = token;

      socket.onopen = () => {
        wsReconnectAttempts = 0;
        const fresh = bridge.getSession()?.accessToken || token;
        lastToken = fresh;
        wsJoinedUserTopic = userTopic;
        socket.send(JSON.stringify({
          topic: userTopic,
          event: 'phx_join',
          payload: {
            config: {
              broadcast: { self: false },
              postgres_changes: [
                { event: '*', schema: 'public', table: 'dm_messages' },
                { event: '*', schema: 'public', table: 'dm_message_envelopes' },
                { event: '*', schema: 'public', table: 'dm_reactions' },
                { event: 'UPDATE', schema: 'public', table: 'dm_participant_state' }
              ]
            },
            access_token: fresh
          },
          ref: String(wsRef++)
        }));
        if (state.activeConvId) joinTypingTopic(state.activeConvId);

        svc.updatePresence(document.visibilityState === 'visible');
        presenceTimer = setInterval(() => {
          if (document.visibilityState === 'visible' && uid()) svc.updatePresence(true);
        }, 75_000);

        wsHeartbeat = setInterval(() => {
          if (socket.readyState !== 1) return;
          const next = bridge.getSession()?.accessToken;
          if (next && next !== lastToken) {
            lastToken = next;
            socket.send(JSON.stringify({ topic: userTopic, event: 'access_token', payload: { access_token: next }, ref: String(wsRef++) }));
          }
          socket.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(wsRef++) }));
        }, 25_000);
      };

      socket.onmessage = (evt) => {
        try {
          const pkt = JSON.parse(evt.data);
          // Ephemeral typing broadcast
          if (pkt?.event === 'broadcast' && pkt?.payload?.event === 'typing') {
            const p = pkt.payload.payload || {};
            if (p.conv_id === state.activeConvId && p.user_id && p.user_id !== uid()) {
              state.peerTyping = true;
              if (mounted) {
                renderChatHeader();
                renderTypingBubble();
              }
              if (peerTypingTimer) clearTimeout(peerTypingTimer);
              peerTypingTimer = setTimeout(() => {
                state.peerTyping = false;
                if (mounted) {
                  renderChatHeader();
                  renderTypingBubble();
                }
              }, 3200);
            }
            return;
          }

          if (pkt?.event !== 'postgres_changes' || !pkt?.payload?.data) return;
          const data = pkt.payload.data;
          const table = data.table;
          const evType = String(data.type || '').toUpperCase();
          const rec = data.record || null;

          if (table === 'dm_messages' && rec) {
            handleRealtimeMessage(evType, rec);
          } else if (table === 'dm_message_envelopes' && rec) {
            handleRealtimeEnvelope(evType, rec);
          } else if (table === 'dm_reactions' && rec) {
            handleRealtimeReaction(rec);
          } else if (table === 'dm_participant_state' && rec) {
            handleRealtimeReadState(rec);
          }
        } catch (_) {}
      };

      socket.onclose = () => {
        if (ws === socket) ws = null;
        if (wsHeartbeat) { clearInterval(wsHeartbeat); wsHeartbeat = null; }
        if (presenceTimer) { clearInterval(presenceTimer); presenceTimer = null; }
        wsJoinedUserTopic = null;
        wsJoinedTypingTopic = null;
        if (uid() && wsReconnectAttempts < 8) {
          const delay = Math.min(20000, 1500 * Math.pow(1.6, wsReconnectAttempts++));
          wsReconnectTimer = setTimeout(() => ensureRealtimeConnected(), delay);
        }
      };
    } catch (_) {}
  }

  function handleRealtimeMessage(evType, rec) {
    if (!rec?.conversation_id) return;
    const myId = uid();
    const isMyActiveConv = state.activeConvId === rec.conversation_id;

    if (isMyActiveConv) {
      if (evType === 'INSERT') {
        const exists = state.messages.some((m) => m.id === rec.id || (rec.client_nonce && m._nonce === rec.client_nonce));
        if (!exists) {
          mergeIncomingMessage({ ...rec, _nonce: rec.client_nonce || undefined, reactions: [] });
          if (rec.sender_id !== myId) {
            state.peerTyping = false;
            if (mounted) {
              renderChatHeader();
              renderTypingBubble();
            }
            if (state.activeConv?.status === 'active') {
              svc.markRead(rec.conversation_id, rec.id).catch(() => {});
            }
          }
          if (mounted) {
            renderMessagesList();
            resolveVisibleMediaUrls();
            scrollToBottom(true);
          }
        } else if (rec.client_nonce) {
          mergeIncomingMessage(rec);
          if (mounted) renderMessagesList();
        }
      } else if (evType === 'UPDATE') {
        const m = state.messages.find((x) => x.id === rec.id);
        if (m) {
          Object.assign(m, {
            content: rec.deleted_at ? '' : rec.content,
            edited_at: rec.edited_at,
            deleted_at: rec.deleted_at,
            pinned_at: rec.pinned_at
          });
          if (mounted) {
            renderMessagesList();
            renderPinnedBar();
          }
        }
      }
    }

    if (evType === 'INSERT' && rec.sender_id !== myId) {
      const isEnc = Number(rec.encryption_version || 0) >= 1;
      const peerName = isEnc ? 'New encrypted message' : (profileCache.get(rec.sender_id)?.username || 'New message');
      maybeShowBrowserNotification({
        title: peerName,
        body: isEnc ? 'Open Anime Universe to read.' : previewTextForMessage(rec),
        convId: rec.conversation_id,
        msgId: rec.id
      });
    }
    loadInbox(true);
  }

  async function handleRealtimeEnvelope(evType, env) {
    if (!env?.message_id || !env?.conversation_id) return;
    if (evType !== 'INSERT' && evType !== 'UPDATE') return;
    let myDev = e2ee.getCurrentDevice();
    if (!myDev?.id) {
      myDev = await e2ee.ensureReady().catch(() => null);
    }
    if (!myDev?.id || env.recipient_device_row_id !== myDev.id) return;
    const dec = await e2ee.decryptEnvelope(env).catch(() => ({ ok: false }));
    if (state.activeConvId === env.conversation_id) {
      const m = state.messages.find((x) => x.id === env.message_id);
      if (m) {
        if (dec.ok && dec.payload) applyDecryptedPayloadToMsg(m, dec.payload, Number(env.revision || 0));
        else { m._encrypted = true; m._decryptFailed = true; m._decryptError = dec.error || 'Unable to decrypt.'; }
        if (mounted) {
          renderMessagesList();
          renderPinnedBar();
        }
      } else {
        loadMessagesPage({ reset: true });
      }
    }
  }

  function handleRealtimeReaction(rec) {
    if (!rec?.message_id) return;
    if (state.activeConvId && state.messages.some((m) => m.id === rec.message_id)) {
      // Lightweight targeted refresh preserves exact reaction counts & mutual privacy
      loadMessagesPage({ reset: true });
    }
  }

  function handleRealtimeReadState(rec) {
    if (!rec?.conversation_id || rec.conversation_id !== state.activeConvId) return;
    if (rec.user_id && rec.user_id !== uid()) {
      // Only honor peer read receipt when privacy allows
      if (state.privacy?.show_read_receipts === false) return;
      state.peerLastReadId = rec.last_read_message_id || state.peerLastReadId;
      state.peerLastReadAt = rec.last_read_at || state.peerLastReadAt;
      if (mounted) renderMessagesList();
    }
  }

  // -------------------------------------------------------------------------
  // RENDERING
  // -------------------------------------------------------------------------
  function renderShell() {
    if (!rootEl) return;
    rootEl.innerHTML = `
      <div class="au-msg-app">
        <div class="au-msg-shell">
          <div class="au-msg-inbox" id="au-msg-inbox-pane"></div>
          <div class="au-msg-chat ${state.activeConvId ? 'open' : ''}" id="au-msg-chat-pane"></div>
          <div class="au-msg-mask" id="au-msg-mask"></div>
          <div class="au-msg-sheet" id="au-msg-sheet" role="dialog" aria-modal="true"></div>
          <div id="au-msg-lightbox-slot"></div>
          <div id="au-msg-toast-slot"></div>
        </div>
      </div>
    `;
    const mask = rootEl.querySelector('#au-msg-mask');
    if (mask) mask.onclick = () => closeSheet();
    renderInbox();
    if (state.activeConvId) renderChatOverlay();
  }

  function renderInbox() {
    const pane = rootEl?.querySelector('#au-msg-inbox-pane');
    if (!pane) return;
    const convs = filteredInboxConversations();
    const reqCount = state.requests.length;
    const activeCount = state.conversations.filter((c) => !c.archived_at).length;

    let listHtml = '';
    if (!uid()) {
      listHtml = `<div class="au-msg-empty-box">Sign in to view and send direct messages.</div>`;
    } else if (state.tab === 'requests') {
      if (!state.requests.length) {
        listHtml = `<div class="au-msg-empty-box">No pending message requests.</div>`;
      } else {
        listHtml = state.requests
          .map((r) => `
            <div class="au-msg-req-card">
              <div class="au-msg-req-head" data-open-conv="${esc(r.id)}" style="cursor:pointer;">
                ${renderAvatarHtml(r.peer, 42, false)}
                <div class="au-msg-req-info">
                  <b>${esc(getPeerDisplayName(r.peer))}</b>
                  <small>${esc(r.preview || 'Wants to message you')}</small>
                </div>
                <span class="au-msg-c-time">${esc(formatRelTime(r.created_at))}</span>
              </div>
              <div class="au-msg-req-actions">
                <button type="button" class="au-msg-btn au-msg-btn-gold" data-req-action="accept" data-req-id="${esc(r.id)}">Accept</button>
                <button type="button" class="au-msg-btn au-msg-btn-ghost" data-req-action="ignore" data-req-id="${esc(r.id)}">Ignore</button>
                <button type="button" class="au-msg-btn au-msg-btn-danger" data-req-action="decline" data-req-id="${esc(r.id)}">Decline</button>
              </div>
            </div>
          `)
          .join('');
      }
    } else if (state.inboxLoading && !state.inboxLoadedOnce) {
      listHtml = `<div class="au-msg-empty-box">Loading conversations…</div>`;
    } else if (!convs.length) {
      listHtml = state.tab === 'archived'
        ? `<div class="au-msg-empty-box">No archived conversations.</div>`
        : `<div class="au-msg-empty-box">No messages yet. Tap <b>+</b> to start a private conversation.</div>`;
    } else {
      listHtml = convs
        .map((c) => {
          const muted = isMutedNow(c.muted_until);
          const unread = muted ? 0 : Math.max(0, Number(c.unread_count || 0));
          const isUnread = unread > 0 || Boolean(c.manual_unread);
          const badgeHtml = unread > 0
            ? `<span class="au-msg-c-badge">${unread > 99 ? '99+' : unread}</span>`
            : c.manual_unread
              ? `<span class="au-msg-c-badge dot-only"></span>`
              : '';
          const preview = c.last_message ? previewTextForMessage(c.last_message) : 'Start chatting';
          const prefix = c.last_message && c.last_message.sender_id === uid() && !c.last_message.deleted ? 'You: ' : '';
          return `
            <button type="button" class="au-msg-conv ${isUnread ? 'unread' : ''}" data-open-conv="${esc(c.id)}">
              ${renderAvatarHtml(c.peer, 50, true)}
              <div class="au-msg-c-body">
                <div class="au-msg-c-name-row">
                  <span class="au-msg-c-name">${esc(getPeerDisplayName(c.peer))}</span>
                  ${c.pinned_at ? `<span class="au-msg-c-meta-ico" title="Pinned">📌</span>` : ''}
                  ${muted ? `<span class="au-msg-c-meta-ico muted" title="Muted">🔕</span>` : ''}
                </div>
                <div class="au-msg-c-prev">${esc(prefix + preview)}</div>
              </div>
              <div class="au-msg-c-side">
                <span class="au-msg-c-time">${esc(formatRelTime(c.last_message_at))}</span>
                ${badgeHtml}
              </div>
            </button>
          `;
        })
        .join('');
    }

    const headText = state.tab === 'requests' ? 'REQUESTS' : state.tab === 'archived' ? 'ARCHIVED' : 'RECENT';
    pane.innerHTML = `
      <div class="au-msg-top">
        <div>
          <h1>Messages</h1>
          <div class="au-msg-caps"><b>${state.totalUnread}</b> unread · ${activeCount} chats</div>
        </div>
        <button type="button" class="au-msg-icon-btn" id="au-msg-new-btn" title="New message" aria-label="New message">${ICONS.plus}</button>
      </div>

      <label class="au-msg-search" aria-label="Search messages">
        ${ICONS.search}
        <input id="au-msg-inbox-search" type="search" placeholder="Search messages" value="${esc(state.inboxSearch)}" autocomplete="off" />
      </label>

      <div class="au-msg-hero-row">
        <button type="button" class="au-msg-hero-general" id="au-msg-open-general" aria-label="Open General community chat">
          <span class="au-msg-hero-hash">#</span>
          <span class="au-msg-hero-general-body">
            <b>General</b>
            <small>Community chat</small>
          </span>
          ${(() => {
            const genUnread = typeof callbacks.getGeneralUnreadCount === 'function' ? Number(callbacks.getGeneralUnreadCount() || 0) : 0;
            return genUnread > 0 ? `<span class="au-msg-c-badge">${genUnread > 99 ? '99+' : genUnread}</span>` : '';
          })()}
        </button>
        <button type="button" class="au-msg-hero-reels" id="au-msg-open-reels" aria-label="Open Reels">
          ${ICONS.reels}
          <span>Reels</span>
        </button>
      </div>

      <div class="au-msg-label-row">
        <h2>${headText}</h2>
        <button type="button" class="au-msg-req-pill ${state.tab === 'requests' ? 'active' : ''}" id="au-msg-req-toggle">
          <span>${state.tab === 'requests' ? 'Back' : 'Requests'}</span>
          ${reqCount > 0 ? `<span class="au-msg-req-pill-badge">${reqCount}</span>` : ''}
        </button>
      </div>

      <div class="au-msg-conv-list">${listHtml}</div>
    `;

    pane.querySelector('#au-msg-new-btn')?.addEventListener('click', () => {
      if (!uid()) { showLocalToast('Sign in to send messages.'); return; }
      openNewMessageSheet();
    });
    pane.querySelector('#au-msg-open-general')?.addEventListener('click', () => {
      if (typeof callbacks.onOpenGeneral === 'function') callbacks.onOpenGeneral();
    });
    pane.querySelector('#au-msg-open-reels')?.addEventListener('click', () => {
      if (typeof callbacks.onOpenReels === 'function') callbacks.onOpenReels();
    });
    pane.querySelector('#au-msg-req-toggle')?.addEventListener('click', () => {
      state.tab = state.tab === 'requests' ? 'recent' : 'requests';
      loadInbox(false);
    });
    pane.querySelectorAll('[data-open-conv]').forEach((el) => {
      el.addEventListener('click', () => openConversationById(el.getAttribute('data-open-conv')));
    });
    pane.querySelectorAll('[data-req-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleRespondRequest(btn.getAttribute('data-req-id'), btn.getAttribute('data-req-action'));
      });
    });
    const searchInp = pane.querySelector('#au-msg-inbox-search');
    if (searchInp) {
      searchInp.addEventListener('input', () => {
        state.inboxSearch = searchInp.value;
        if (inboxSearchTimer) clearTimeout(inboxSearchTimer);
        inboxSearchTimer = setTimeout(() => loadInbox(true), 240);
      });
    }
  }

  function renderChatOverlay() {
    const chatEl = rootEl?.querySelector('#au-msg-chat-pane');
    if (!chatEl || !state.activeConv) return;
    chatEl.classList.add('open');
    syncOverlayLayer();
    chatEl.innerHTML = `
      <div class="au-msg-chat-head" id="au-msg-chat-head"></div>
      <div id="au-msg-chat-search-slot"></div>
      <div id="au-msg-pinned-slot"></div>
      <div id="au-msg-req-banner-slot"></div>
      <div class="au-msg-messages" id="au-msg-messages" role="log" aria-live="polite"></div>
      <div class="au-msg-composer-wrap">
        <div id="au-msg-picker-slot"></div>
        <div id="au-msg-composer-bar-slot"></div>
        <div class="au-msg-composer">
          <div class="au-msg-input-wrap">
            <input type="file" id="au-msg-file-input" accept="image/jpeg,image/png,image/webp,image/gif" hidden />
            <textarea id="au-msg-input" rows="1" placeholder="Message..." maxlength="2000"></textarea>
            <button type="button" class="au-msg-tool-btn ${state.pickerOpen ? 'on' : ''}" id="au-msg-picker-btn" title="Emoji &amp; GIFs" aria-label="Emoji and GIFs">${ICONS.smile}</button>
          </div>
          <button type="button" class="au-msg-send-btn" id="au-msg-send-btn" aria-label="Send message">${ICONS.send}</button>
        </div>
      </div>
    `;

    renderChatHeader();
    renderChatSearchBar();
    renderPinnedBar();
    renderRequestBanner();
    renderMessagesList();
    renderComposerBar();
    renderPicker();

    const inp = chatEl.querySelector('#au-msg-input');
    const fileInp = chatEl.querySelector('#au-msg-file-input');
    const scroller = chatEl.querySelector('#au-msg-messages');

    chatEl.querySelector('#au-msg-attach-btn')?.addEventListener('click', () => fileInp?.click());
    fileInp?.addEventListener('change', () => {
      const f = fileInp.files?.[0];
      fileInp.value = '';
      if (f) handleFileSelected(f);
    });
    chatEl.querySelector('#au-msg-picker-btn')?.addEventListener('click', () => {
      state.pickerOpen = !state.pickerOpen;
      if (state.pickerOpen && isMobileLikeViewport() && inp && document.activeElement === inp) {
        lastDmCaret = inp.selectionStart ?? inp.value.length;
        inp.blur();
      }
      renderPicker();
      if (state.pickerOpen) {
        if (state.pickerTab === 'emoji') ensureEmojiFoldersLoaded();
        else loadGifs();
      }
    });
    chatEl.querySelector('#au-msg-send-btn')?.addEventListener('click', () => {
      lastDmCaret = null;
      handleSend();
    });

    if (inp) {
      inp.value = memoryDrafts[state.activeConvId] || drafts[state.activeConvId] || '';
      lastDmCaret = inp.value.length;
      autoSizeTextarea(inp);
      const trackCaret = () => {
        if (document.activeElement === inp) lastDmCaret = inp.selectionStart ?? inp.value.length;
      };
      inp.addEventListener('input', () => {
        trackCaret();
        if (state.activeConvId) {
          // Keep drafts in memory only so sensitive message text is never persisted to localStorage
          if (inp.value) memoryDrafts[state.activeConvId] = inp.value;
          else delete memoryDrafts[state.activeConvId];
          if (drafts[state.activeConvId]) {
            delete drafts[state.activeConvId];
            writeJsonStorage(DRAFTS_KEY, drafts);
          }
        }
        autoSizeTextarea(inp);
        if (inp.value.trim()) sendTypingBroadcast();
      });
      inp.addEventListener('click', trackCaret);
      inp.addEventListener('keyup', trackCaret);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          lastDmCaret = null;
          handleSend();
        }
      });
    }

    if (scroller) {
      scroller.addEventListener('scroll', () => {
        if (scroller.scrollTop < 60 && state.hasMoreOlder && !state.loadingOlder && !state.messagesLoading) {
          loadMessagesPage({ reset: false });
        }
      }, { passive: true });
    }

    // Proper visualViewport sync for mobile keyboards (prevents status-bar overlap & black void)
    cleanupDmViewportSync();
    const vv = window.visualViewport;
    let baselineHeight = Math.max(window.innerHeight || 0, vv ? vv.height : 0);
    let lastWidth = window.innerWidth || 0;
    const vvTimers = [];

    const clearChatVvInline = () => {
      chatEl.classList.remove('is-kb-open');
      chatEl.style.top = '';
      chatEl.style.left = '';
      chatEl.style.width = '';
      chatEl.style.height = '';
      chatEl.style.right = '';
      chatEl.style.bottom = '';
      chatEl.style.transform = '';
      document.documentElement.classList.remove('au-dm-keyboard-open');
      document.body.classList.remove('au-dm-keyboard-open');
    };

    const syncDmViewport = () => {
      if (!mounted || !state.activeConvId || !chatEl.isConnected) {
        clearChatVvInline();
        return;
      }
      const curW = window.innerWidth || 0;
      const curH = vv ? vv.height : (window.innerHeight || 0);
      if (Math.abs(curW - lastWidth) > 40) {
        lastWidth = curW;
        baselineHeight = Math.max(window.innerHeight || 0, curH);
      } else if (curH > baselineHeight) {
        baselineHeight = curH;
      }
      if (curW > 768) {
        clearChatVvInline();
        return;
      }
      const visualDelta = vv ? (window.innerHeight - vv.height) : 0;
      const layoutDelta = baselineHeight - curH;
      const kbOpen = visualDelta > 80 || layoutDelta > 110;

      document.documentElement.classList.toggle('au-dm-keyboard-open', kbOpen);
      document.body.classList.toggle('au-dm-keyboard-open', kbOpen);
      chatEl.classList.toggle('is-kb-open', kbOpen);

      if (kbOpen && vv) {
        const wasNearBottom = scroller
          ? (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight) < 140
          : false;
        chatEl.style.top = `${Math.max(0, Math.round(vv.offsetTop))}px`;
        chatEl.style.left = `${Math.max(0, Math.round(vv.offsetLeft))}px`;
        chatEl.style.width = `${Math.round(vv.width)}px`;
        chatEl.style.height = `${Math.round(vv.height)}px`;
        chatEl.style.right = 'auto';
        chatEl.style.bottom = 'auto';
        chatEl.style.transform = 'none';
        if (window.scrollY !== 0 || window.scrollX !== 0) {
          try { window.scrollTo(0, 0); } catch (_) {}
        }
        if (wasNearBottom && scroller) {
          requestAnimationFrame(() => { scroller.scrollTop = scroller.scrollHeight; });
        }
      } else {
        clearChatVvInline();
      }
    };

    const onInpFocus = () => {
      // On mobile, opening the soft keyboard closes the emoji picker so they never overlap.
      if (isMobileLikeViewport() && state.pickerOpen) {
        state.pickerOpen = false;
        renderPicker();
      }
      try { window.scrollTo(0, 0); } catch (_) {}
      requestAnimationFrame(syncDmViewport);
      vvTimers.push(setTimeout(syncDmViewport, 120));
      vvTimers.push(setTimeout(syncDmViewport, 300));
    };

    const onInpBlur = () => {
      vvTimers.push(setTimeout(syncDmViewport, 120));
      vvTimers.push(setTimeout(syncDmViewport, 320));
    };

    inp?.addEventListener('focus', onInpFocus);
    inp?.addEventListener('blur', onInpBlur);
    vv?.addEventListener('resize', syncDmViewport);
    vv?.addEventListener('scroll', syncDmViewport);
    window.addEventListener('resize', syncDmViewport);

    dmViewportCleanup = () => {
      vvTimers.forEach((t) => clearTimeout(t));
      vvTimers.length = 0;
      inp?.removeEventListener('focus', onInpFocus);
      inp?.removeEventListener('blur', onInpBlur);
      vv?.removeEventListener('resize', syncDmViewport);
      vv?.removeEventListener('scroll', syncDmViewport);
      window.removeEventListener('resize', syncDmViewport);
      clearChatVvInline();
    };
  }

  function autoSizeTextarea(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(112, Math.max(36, el.scrollHeight))}px`;
  }

  function renderChatHeader() {
    const head = rootEl?.querySelector('#au-msg-chat-head');
    if (!head || !state.activeConv) return;
    const peer = state.activeConv.peer || {};
    const muted = isMutedNow(state.activeConv.muted_until);
    const statusClass = state.peerTyping ? 'typing' : peer.presence?.is_online ? '' : 'off';
    const statusText = state.peerTyping ? 'typing…' : formatLastSeen(peer.presence);

    const e2eeWarn = Boolean(peer.id && e2eeWarnings.has(peer.id));
    const e2eeSt = e2ee.getStatus();
    const lockTitle = e2eeWarn
      ? 'Security code changed — tap to verify'
      : e2eeSt.status === 'ready'
        ? 'End-to-end encrypted — tap to verify security code'
        : 'Encryption settings & devices';

    head.innerHTML = `
      <button type="button" class="au-msg-icon-btn" id="au-msg-back-btn" aria-label="Back to messages">${ICONS.back}</button>
      ${renderAvatarHtml(peer, 40, true)}
      <div class="au-msg-who">
        <div class="au-msg-name">${esc(getPeerDisplayName(peer))}</div>
        <div class="au-msg-status ${statusClass}">${esc(statusText)}</div>
      </div>
      <div class="au-msg-head-btns">
        <button type="button" class="au-msg-icon-btn ${e2eeWarn ? 'on' : ''}" id="au-msg-e2ee-btn" title="${esc(lockTitle)}" aria-label="${esc(lockTitle)}" style="color:${e2eeWarn ? '#ff9f43' : e2eeSt.status === 'ready' ? 'var(--m-gold, #d4af37)' : 'inherit'};">${ICONS.lock}</button>
        <button type="button" class="au-msg-icon-btn ${state.chatSearchOpen ? 'on' : ''}" id="au-msg-search-toggle" title="Search &amp; Filter" aria-label="Search messages">${ICONS.search}</button>
        <button type="button" class="au-msg-icon-btn" id="au-msg-opts-btn" title="More options" aria-label="More options">${ICONS.more}</button>
      </div>
    `;

    head.querySelector('#au-msg-back-btn')?.addEventListener('click', () => closeConversation());
    head.querySelector('#au-msg-e2ee-btn')?.addEventListener('click', () => openSafetyNumberSheet());
    head.querySelector('#au-msg-search-toggle')?.addEventListener('click', () => {
      state.chatSearchOpen = !state.chatSearchOpen;
      state.filterPopOpen = false;
      renderChatHeader();
      renderChatSearchBar();
    });
    head.querySelector('#au-msg-opts-btn')?.addEventListener('click', () => openChatOptionsSheet());
  }

  function renderChatSearchBar() {
    const slot = rootEl?.querySelector('#au-msg-chat-search-slot');
    if (!slot) return;
    if (!state.chatSearchOpen && !state.mediaFilter && !state.fromUserId) {
      slot.innerHTML = '';
      return;
    }
    const peer = state.activeConv?.peer || {};
    const chips = [];
    if (state.fromUserId) {
      const label = state.fromUserId === uid() ? 'From: You' : `From: ${getPeerDisplayName(peer)}`;
      chips.push(`<span class="au-msg-f-chip">${esc(label)}</span>`);
    }
    if (state.mediaFilter) {
      chips.push(`<span class="au-msg-f-chip">Has: ${esc(state.mediaFilter)}</span>`);
    }

    slot.innerHTML = `
      <div class="au-msg-chat-search">
        <div class="au-msg-cs-wrap">
          ${ICONS.search}
          <input id="au-msg-chat-search-inp" type="search" placeholder="Search in conversation…" value="${esc(state.chatSearchQuery)}" />
          <button type="button" class="au-msg-cs-filter-btn ${state.filterPopOpen || state.mediaFilter || state.fromUserId ? 'active' : ''}" id="au-msg-filter-btn" aria-label="Filter messages">${ICONS.filter}</button>
        </div>
        <span class="au-msg-cs-count">${state.messages.length} shown</span>
        ${state.filterPopOpen ? `
          <div class="au-msg-filter-pop">
            <div class="au-msg-fp-head"><span>Filter messages</span></div>
            <div class="au-msg-fp-list">
              <button type="button" class="au-msg-fp-item" data-fp-from="${esc(uid())}">${ICONS.user}<span>From you</span></button>
              <button type="button" class="au-msg-fp-item" data-fp-from="${esc(peer.id || '')}">${ICONS.user}<span>From ${esc(getPeerDisplayName(peer))}</span></button>
              <button type="button" class="au-msg-fp-item" data-fp-media="image">${ICONS.image}<span>Has image</span></button>
              <button type="button" class="au-msg-fp-item" data-fp-media="gif">${ICONS.smile}<span>Has GIF</span></button>
              <button type="button" class="au-msg-fp-item" data-fp-media="link">${ICONS.link}<span>Has link</span></button>
              <button type="button" class="au-msg-fp-item" data-fp-media="anime">${ICONS.anime}<span>Has anime</span></button>
              <button type="button" class="au-msg-fp-item" data-fp-media="pinned">${ICONS.pin}<span>Pinned</span></button>
            </div>
          </div>
        ` : ''}
      </div>
      ${chips.length ? `<div class="au-msg-filter-chips">${chips.join('')}<button type="button" class="au-msg-f-clear" id="au-msg-clear-filters">Clear</button></div>` : ''}
    `;

    const inp = slot.querySelector('#au-msg-chat-search-inp');
    if (inp) {
      inp.addEventListener('input', () => {
        state.chatSearchQuery = inp.value;
        if (chatSearchTimer) clearTimeout(chatSearchTimer);
        chatSearchTimer = setTimeout(() => loadMessagesPage({ reset: true }), 260);
      });
    }
    slot.querySelector('#au-msg-filter-btn')?.addEventListener('click', () => {
      state.filterPopOpen = !state.filterPopOpen;
      renderChatSearchBar();
    });
    slot.querySelectorAll('[data-fp-from]').forEach((b) => {
      b.addEventListener('click', () => {
        state.fromUserId = b.getAttribute('data-fp-from') || null;
        state.filterPopOpen = false;
        renderChatSearchBar();
        loadMessagesPage({ reset: true });
      });
    });
    slot.querySelectorAll('[data-fp-media]').forEach((b) => {
      b.addEventListener('click', () => {
        state.mediaFilter = b.getAttribute('data-fp-media') || null;
        state.filterPopOpen = false;
        renderChatSearchBar();
        loadMessagesPage({ reset: true });
      });
    });
    slot.querySelector('#au-msg-clear-filters')?.addEventListener('click', () => {
      state.mediaFilter = null;
      state.fromUserId = null;
      state.chatSearchQuery = '';
      renderChatSearchBar();
      loadMessagesPage({ reset: true });
    });
  }

  function renderPinnedBar() {
    const slot = rootEl?.querySelector('#au-msg-pinned-slot');
    if (!slot) return;
    const pinned = state.messages.filter((m) => m.pinned_at && !m.deleted_at);
    if (!pinned.length) {
      slot.innerHTML = '';
      return;
    }
    const idx = state.pinCycleIdx % pinned.length;
    const m = pinned[idx];
    slot.innerHTML = `
      <div class="au-msg-pinned-bar" id="au-msg-pin-jump" role="button" tabindex="0">
        <span class="au-msg-pinned-icon">${ICONS.pin}</span>
        <div class="au-msg-pinned-body">
          <span class="au-msg-pinned-label">Pinned ${pinned.length > 1 ? `${idx + 1}/${pinned.length}` : 'message'}</span>
          <span class="au-msg-pinned-text">${esc(previewTextForMessage(m))}</span>
        </div>
        <button type="button" class="au-msg-pinned-close" id="au-msg-unpin-bar" title="Unpin" aria-label="Unpin message">&times;</button>
      </div>
    `;
    slot.querySelector('#au-msg-pin-jump')?.addEventListener('click', () => {
      jumpToMessage(m.id);
      if (pinned.length > 1) {
        state.pinCycleIdx = (idx + 1) % pinned.length;
        renderPinnedBar();
      }
    });
    slot.querySelector('#au-msg-unpin-bar')?.addEventListener('click', (e) => {
      e.stopPropagation();
      handleTogglePin(m.id);
    });
  }

  function renderRequestBanner() {
    const slot = rootEl?.querySelector('#au-msg-req-banner-slot');
    if (!slot || !state.activeConv) return;
    if (state.activeConv.status !== 'pending') {
      slot.innerHTML = '';
      return;
    }
    const isIncoming = state.activeConv.requested_by !== uid();
    if (isIncoming) {
      slot.innerHTML = `
        <div class="au-msg-req-banner">
          <p>Message request from <b>${esc(getPeerDisplayName(state.activeConv.peer))}</b></p>
          <div class="au-msg-req-banner-btns">
            <button type="button" class="au-msg-btn au-msg-btn-gold" id="au-msg-b-accept">Accept</button>
            <button type="button" class="au-msg-btn au-msg-btn-ghost" id="au-msg-b-ignore">Ignore</button>
            <button type="button" class="au-msg-btn au-msg-btn-danger" id="au-msg-b-decline">Decline</button>
          </div>
        </div>
      `;
      slot.querySelector('#au-msg-b-accept')?.addEventListener('click', () => handleRespondRequest(state.activeConvId, 'accept'));
      slot.querySelector('#au-msg-b-ignore')?.addEventListener('click', () => handleRespondRequest(state.activeConvId, 'ignore'));
      slot.querySelector('#au-msg-b-decline')?.addEventListener('click', () => handleRespondRequest(state.activeConvId, 'decline'));
    } else {
      slot.innerHTML = `
        <div class="au-msg-req-banner">
          <p>Request sent — you can send up to 2 intro messages until accepted.</p>
        </div>
      `;
    }
  }

  function renderMessagesList() {
    const scroller = rootEl?.querySelector('#au-msg-messages');
    if (!scroller) return;
    if (state.messagesLoading && state.messages.length === 0) {
      scroller.innerHTML = `<div class="au-msg-empty-box">Loading messages…</div>`;
      return;
    }
    if (state.messages.length === 0) {
      scroller.innerHTML = `<div class="au-msg-empty-box">${state.chatSearchQuery || state.mediaFilter || state.fromUserId ? 'No matching messages.' : 'Say hello to start your conversation.'}</div>`;
      return;
    }

    const myId = uid();
    const peerReadMs = state.peerLastReadAt ? new Date(state.peerLastReadAt).getTime() : 0;
    let html = '';
    if (state.hasMoreOlder) {
      html += `<button type="button" class="au-msg-load-older" id="au-msg-load-older">${state.loadingOlder ? 'Loading…' : 'Load older messages'}</button>`;
    }

    let lastDateKey = '';
    let prevSender = null;
    let prevTs = 0;

    state.messages.forEach((m) => {
      const dk = dateKey(m.created_at);
      if (dk && dk !== lastDateKey) {
        lastDateKey = dk;
        html += `<div class="au-msg-date-chip">${esc(formatDateChip(m.created_at))}</div>`;
        prevSender = null;
      }
      if (state.initialUnreadBoundaryId && m.id === state.initialUnreadBoundaryId) {
        html += `<div class="au-msg-unread-sep"><span>New messages</span></div>`;
      }

      const isMe = m.sender_id === myId;
      const ts = new Date(m.created_at).getTime() || 0;
      const grouped = prevSender === m.sender_id && Math.abs(ts - prevTs) < 5 * 60 * 1000;
      prevSender = m.sender_id;
      prevTs = ts;

      const isDeleted = Boolean(m.deleted_at);
      const replyHtml = m.reply_to && !isDeleted
        ? `<div class="au-msg-reply-quote" data-jump-msg="${esc(m.reply_to.id)}">↩ ${esc(m.reply_to.sender_id === myId ? 'You' : getPeerDisplayName(state.activeConv?.peer))}: ${esc(m.reply_to.deleted ? 'Message unsent' : previewTextForMessage(m.reply_to))}</div>`
        : '';

      let bubbleCls = 'au-msg-bubble';
      let innerHtml = '';
      if (isDeleted) {
        bubbleCls += ' deleted';
        innerHtml = 'Message unsent';
      } else if (m._decryptFailed) {
        bubbleCls += ' deleted';
        innerHtml = `${esc(m._decryptError || 'Encrypted message — unavailable on this device.')}`;
      } else if (m.message_type === 'image') {
        bubbleCls += ' img-bubble';
        const src = mediaUrlMap.get(m.media_path) || '';
        innerHtml = `<img data-dm-media-path="${esc(m.media_path || '')}" ${src ? `src="${esc(src)}"` : ''} alt="Shared image" data-lightbox-src="${esc(src)}" loading="lazy" />`;
        if (m.content) {
          innerHtml += `<div class="au-msg-img-caption">${formatRichContentHtml(m.content).html}</div>`;
        }
      } else if (m.message_type === 'gif' && isSafeHttpsUrl(m.media_path)) {
        bubbleCls += ' gif-bubble';
        innerHtml = `<img src="${esc(m.media_path)}" alt="GIF" data-lightbox-src="${esc(m.media_path)}" loading="lazy" />`;
      } else if (m.message_type === 'anime' && m.anime) {
        const a = m.anime;
        innerHtml = `<div><b>★ ${esc(a.title || 'Anime')}</b>${a.format ? ` · ${esc(a.format)}` : ''}${a.episodes ? ` · ${esc(a.episodes)} eps` : ''}${m.content ? `<div style="margin-top:4px;">${formatRichContentHtml(m.content).html}</div>` : ''}</div>`;
      } else {
        const formatted = formatRichContentHtml(m.content);
        if (formatted.isSoloCustomEmoji) bubbleCls += ' solo-emoji';
        innerHtml = formatted.html;
      }

      const rxList = Array.isArray(m.reactions) ? m.reactions : [];
      const rxHtml = !isDeleted && rxList.length
        ? `<div class="au-msg-reactions">${rxList.map((r) => `<button type="button" class="au-msg-rx-pill ${r.reacted ? 'on' : ''}" data-rx-msg="${esc(m.id)}" data-rx-emoji="${esc(r.emoji)}" title="View reactions">${esc(r.emoji)} <span>${r.count}</span></button>`).join('')}</div>`
        : '';

      const isSeen = isMe && !m._pending && !m._failed && peerReadMs > 0 && ts <= peerReadMs;
      const encBadge = Number(m.encryption_version || 0) >= 1
        ? `<span title="End-to-end encrypted" style="opacity:0.75;">🔒</span>`
        : (!isDeleted && (m.message_type === 'text' || m.message_type === 'emoji')
          ? `<span title="Historical unencrypted message" style="opacity:0.55;">unencrypted</span>`
          : '');
      const metaHtml = `
        <div class="au-msg-time-row">
          ${m.pinned_at && !isDeleted ? `<span title="Pinned">📌</span>` : ''}
          ${encBadge}
          ${m.edited_at && !isDeleted ? `<span>edited</span>` : ''}
          <span>${esc(formatClock(m.created_at))}</span>
          ${isMe && m._pending ? `<span>Sending…</span>` : ''}
          ${isMe && m._failed ? `<button type="button" class="au-msg-retry-btn" data-retry-msg="${esc(m.id)}">Failed · Retry</button>` : ''}
          ${isSeen ? `<span class="au-msg-read-mark" title="Seen">✓✓</span>` : isMe && !m._pending && !m._failed ? `<span>✓</span>` : ''}
        </div>
      `;

      html += `
        <div class="au-msg-row ${isMe ? 'me' : 'them'} ${grouped ? 'grouped' : ''} ${m._pending ? 'pending' : ''} ${m._failed ? 'failed' : ''}" data-msg-id="${esc(m.id)}">
          ${replyHtml}
          <div class="au-msg-bubble-wrap">
            <div class="${bubbleCls}" data-bubble-msg="${esc(m.id)}">${innerHtml}</div>
            ${!isDeleted && !m._pending && !m._failed ? `<button type="button" class="au-msg-menu-trigger" data-open-msg-sheet="${esc(m.id)}" aria-label="Message actions">${ICONS.more}</button>` : ''}
          </div>
          ${rxHtml}
          ${metaHtml}
        </div>
      `;
    });

    if (state.peerTyping) {
      html += `<div class="au-msg-row them" id="au-msg-typing-row"><div class="au-msg-bubble typing"><span></span><span></span><span></span></div></div>`;
    }

    scroller.innerHTML = html;

    scroller.querySelector('#au-msg-load-older')?.addEventListener('click', () => loadMessagesPage({ reset: false }));
    scroller.querySelectorAll('[data-jump-msg]').forEach((el) => {
      el.addEventListener('click', () => jumpToMessage(el.getAttribute('data-jump-msg')));
    });
    scroller.querySelectorAll('[data-reveal-spoiler]').forEach((el) => {
      el.addEventListener('click', (e) => { e.stopPropagation(); el.classList.toggle('revealed'); });
    });
    scroller.querySelectorAll('[data-lightbox-src]').forEach((img) => {
      img.addEventListener('click', (e) => {
        const src = img.getAttribute('data-lightbox-src') || img.src;
        if (src && isSafeHttpsUrl(src)) {
          e.stopPropagation();
          state.lightboxUrl = src;
          renderLightbox();
        }
      });
    });
    scroller.querySelectorAll('[data-retry-msg]').forEach((btn) => {
      btn.addEventListener('click', () => retryFailedMessage(btn.getAttribute('data-retry-msg')));
    });
    scroller.querySelectorAll('[data-rx-msg]').forEach((btn) => {
      btn.addEventListener('click', () => handleReactionToggle(btn.getAttribute('data-rx-msg'), btn.getAttribute('data-rx-emoji')));
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openReactorsSheet(btn.getAttribute('data-rx-msg'));
      });
    });
    scroller.querySelectorAll('[data-open-msg-sheet]').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); openMessageSheet(btn.getAttribute('data-open-msg-sheet')); });
    });
    scroller.querySelectorAll('[data-bubble-msg]').forEach((bub) => {
      const id = bub.getAttribute('data-bubble-msg');
      const m = state.messages.find((x) => x.id === id);
      if (!m || m.deleted_at || m._pending || m._failed) return;
      bub.addEventListener('contextmenu', (e) => { e.preventDefault(); openMessageSheet(id); });
      bub.addEventListener('touchstart', () => {
        longPressTimer = setTimeout(() => openMessageSheet(id), 460);
      }, { passive: true });
      bub.addEventListener('touchend', () => { if (longPressTimer) clearTimeout(longPressTimer); });
      bub.addEventListener('touchmove', () => { if (longPressTimer) clearTimeout(longPressTimer); });
    });
  }

  function renderTypingBubble() {
    const scroller = rootEl?.querySelector('#au-msg-messages');
    if (!scroller) return;
    const existing = scroller.querySelector('#au-msg-typing-row');
    if (state.peerTyping && !existing) {
      const div = document.createElement('div');
      div.className = 'au-msg-row them';
      div.id = 'au-msg-typing-row';
      div.innerHTML = `<div class="au-msg-bubble typing"><span></span><span></span><span></span></div>`;
      scroller.appendChild(div);
      scrollToBottom(true);
    } else if (!state.peerTyping && existing) {
      existing.remove();
    }
  }

  function jumpToMessage(msgId) {
    if (!msgId || !rootEl) return;
    const el = rootEl.querySelector(`.au-msg-row[data-msg-id="${CSS.escape(msgId)}"]`);
    if (!el) {
      showLocalToast('Original message is further up — scroll to load older.');
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('flash-pin');
    void el.offsetWidth;
    el.classList.add('flash-pin');
  }

  function scrollToBottom(smooth = false) {
    const scroller = rootEl?.querySelector('#au-msg-messages');
    if (!scroller) return;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }

  function renderComposerBar() {
    const slot = rootEl?.querySelector('#au-msg-composer-bar-slot');
    if (!slot) return;
    let html = '';
    if (state.editingMsg) {
      html += `
        <div class="au-msg-reply-bar">
          <span><b>Editing:</b> ${esc(previewTextForMessage(state.editingMsg))}</span>
          <button type="button" id="au-msg-cancel-bar" aria-label="Cancel edit">&times;</button>
        </div>
      `;
    } else if (state.replyTo) {
      html += `
        <div class="au-msg-reply-bar">
          <span><b>Replying to ${esc(state.replyTo.sender_id === uid() ? 'yourself' : getPeerDisplayName(state.activeConv?.peer))}:</b> ${esc(previewTextForMessage(state.replyTo))}</span>
          <button type="button" id="au-msg-cancel-bar" aria-label="Cancel reply">&times;</button>
        </div>
      `;
    }
    if (state.pendingUpload) {
      const u = state.pendingUpload;
      html += `
        <div class="au-msg-upload-preview">
          <img src="${esc(u.previewUrl)}" alt="Upload preview" />
          <div class="au-msg-upload-info">
            <b>${esc(u.error ? u.error : u.uploading ? `Uploading ${u.progress}%…` : 'Ready to send')}</b>
            <div class="au-msg-upload-bar"><span style="width:${u.progress}%;"></span></div>
          </div>
          <button type="button" class="au-msg-pinned-close" id="au-msg-cancel-upload" aria-label="Cancel upload">&times;</button>
        </div>
      `;
    }
    slot.innerHTML = html;
    slot.querySelector('#au-msg-cancel-bar')?.addEventListener('click', () => {
      state.replyTo = null;
      state.editingMsg = null;
      const inp = rootEl?.querySelector('#au-msg-input');
      if (inp) { inp.value = ''; autoSizeTextarea(inp); }
      renderComposerBar();
    });
    slot.querySelector('#au-msg-cancel-upload')?.addEventListener('click', () => clearPendingUpload());
  }

  // -------------------------------------------------------------------------
  // UNIFIED PICKER (Dynamic Label-Free Emoji Folders + Unicode + Live GIFs)
  // -------------------------------------------------------------------------
  function renderPicker() {
    const slot = rootEl?.querySelector('#au-msg-picker-slot');
    const toggleBtn = rootEl?.querySelector('#au-msg-picker-btn');
    if (toggleBtn) toggleBtn.classList.toggle('on', state.pickerOpen);
    if (!slot) return;
    const prevCats = slot.querySelector('.au-msg-gif-cats');
    if (prevCats) gifCatsScrollLeft = prevCats.scrollLeft;
    if (!state.pickerOpen) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `
      <div class="au-msg-picker" role="dialog" aria-label="Emoji and GIF picker">
        <div class="au-msg-pk-tabs">
          <button type="button" class="au-msg-pk-tab ${state.pickerTab === 'emoji' ? 'active' : ''}" data-pk-tab="emoji">Emoji</button>
          <button type="button" class="au-msg-pk-tab ${state.pickerTab === 'gif' ? 'active' : ''}" data-pk-tab="gif">GIFs</button>
          <button type="button" class="au-msg-pk-tab" id="au-msg-pk-photo-btn" title="Send photo">Photo</button>
          ${state.pickerTab === 'gif' ? `<button type="button" class="au-msg-pk-gear" id="au-msg-gif-key-btn" title="GIPHY API key" aria-label="Configure GIPHY API key">${ICONS.gear}</button>` : ''}
          <button type="button" class="au-msg-pk-close" id="au-msg-pk-close" aria-label="Close picker">&times;</button>
        </div>
        ${state.pickerTab === 'gif' ? `
          <div class="au-msg-gif-search-row">
            <div class="au-msg-gif-search">
              ${ICONS.search}
              <input id="au-msg-gif-search-inp" type="search" placeholder="Search anime GIFs…" value="${esc(state.gifQuery)}" />
            </div>
          </div>
          <div class="au-msg-gif-cats">
            ${GIF_CATEGORIES.map((c) => `<button type="button" class="au-msg-gif-cat ${state.gifCategory === c.id ? 'active' : ''}" data-gif-cat="${esc(c.id)}">${esc(c.label)}</button>`).join('')}
          </div>
        ` : ''}
        <div class="au-msg-pk-body" id="au-msg-pk-body"></div>
        ${state.pickerTab === 'gif' ? `<div class="au-msg-gif-foot"><span>Powered by GIPHY</span><span id="au-msg-gif-foot-count">${gifFavs.length} saved</span></div>` : ''}
      </div>
    `;

    const catsEl = slot.querySelector('.au-msg-gif-cats');
    if (catsEl) {
      catsEl.scrollLeft = gifCatsScrollLeft;
      catsEl.addEventListener('scroll', () => {
        gifCatsScrollLeft = catsEl.scrollLeft;
      }, { passive: true });
    }

    slot.querySelector('#au-msg-pk-photo-btn')?.addEventListener('click', () => {
      state.pickerOpen = false;
      renderPicker();
      rootEl?.querySelector('#au-msg-file-input')?.click();
    });
    slot.querySelectorAll('[data-pk-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        state.pickerTab = b.getAttribute('data-pk-tab');
        state.activeEmojiFolder = null;
        renderPicker();
        if (state.pickerTab === 'emoji') ensureEmojiFoldersLoaded();
        else loadGifs();
      });
    });
    slot.querySelector('#au-msg-pk-close')?.addEventListener('click', () => {
      state.pickerOpen = false;
      renderPicker();
    });
    slot.querySelector('#au-msg-gif-key-btn')?.addEventListener('click', () => {
      state.gifKeyPrompt = !state.gifKeyPrompt;
      renderPickerBody();
    });
    slot.querySelectorAll('[data-gif-cat]').forEach((b) => {
      b.addEventListener('click', () => {
        const nextCat = b.getAttribute('data-gif-cat');
        state.gifCategory = nextCat;
        state.gifQuery = '';
        state.gifKeyPrompt = false;
        const inp = slot.querySelector('#au-msg-gif-search-inp');
        if (inp) inp.value = '';
        slot.querySelectorAll('[data-gif-cat]').forEach((btn) => {
          btn.classList.toggle('active', btn.getAttribute('data-gif-cat') === nextCat);
        });
        if (catsEl) gifCatsScrollLeft = catsEl.scrollLeft;
        loadGifs();
      });
    });
    const gifInp = slot.querySelector('#au-msg-gif-search-inp');
    if (gifInp) {
      gifInp.addEventListener('input', () => {
        state.gifQuery = gifInp.value;
        if (gifSearchTimer) clearTimeout(gifSearchTimer);
        gifSearchTimer = setTimeout(() => loadGifs(), 340);
      });
    }
    renderPickerBody();
  }

  function renderPickerBody() {
    const body = rootEl?.querySelector('#au-msg-pk-body');
    if (!body) return;

    if (state.pickerTab === 'emoji') {
      const prevStd = body.querySelector('.au-msg-std-row');
      if (prevStd) emojiStdScrollLeft = prevStd.scrollLeft;
      const prevChars = body.querySelector('.au-msg-char-strip');
      if (prevChars) emojiCharsScrollLeft = prevChars.scrollLeft;
      const prevSections = body.querySelector('.au-msg-pk-sections');
      if (prevSections) emojiBodyScrollTop = prevSections.scrollTop;

      const folders = Array.isArray(state.emojiFolders) ? state.emojiFolders : [];
      const activeKey = state.activeEmojiFolder?.folder_key || (folders[0]?.folder_key ?? null);

      const stdRowHtml = `
        <div class="au-msg-pk-fixed-group">
          <div class="au-msg-pk-label">Standard Emojis</div>
          <div class="au-msg-std-row" role="list" aria-label="Standard emojis">
            ${UNICODE_EMOJIS.map((e) => `<button type="button" class="au-msg-std-btn" data-pick-unicode="${esc(e)}" aria-label="${esc(e)}">${esc(e)}</button>`).join('')}
          </div>
        </div>
      `;

      const charStripHtml = folders.length > 0 ? `
        <div class="au-msg-pk-fixed-group">
          <div class="au-msg-pk-label">Character Sets</div>
          <div class="au-msg-char-strip" role="tablist" aria-label="Character sets">
            ${folders.map((f, idx) => {
              const label = formatFolderLabel(f, idx);
              const isSelected = activeKey === f.folder_key;
              return `<button type="button" class="au-msg-char-chip ${isSelected ? 'active' : ''}" data-jump-folder="${esc(f.folder_key)}" data-section-idx="${idx}" title="${esc(label)}" aria-label="Jump to ${esc(label)}"><img src="${esc(f.url)}" alt="${esc(label)}" loading="lazy" /></button>`;
            }).join('')}
          </div>
        </div>
      ` : '';

      let sectionsHtml = '';
      if (state.emojiFoldersLoading && folders.length === 0) {
        sectionsHtml = `<div class="au-msg-empty-box" style="padding:18px;">Loading custom emoji sets…</div>`;
      } else if (folders.length === 0) {
        sectionsHtml = `<div class="au-msg-empty-box" style="padding:16px;">No custom emoji sets found yet.</div>`;
      } else {
        sectionsHtml = folders.map((f, idx) => {
          const label = formatFolderLabel(f, idx);
          const items = emojiFolderItemsMap.get(f.folder_key);
          const loading = emojiFolderLoadingSet.has(f.folder_key) || !items;
          const isSelected = activeKey === f.folder_key;
          return `
            <section class="au-msg-pk-section ${isSelected ? 'is-focused' : ''}" data-pk-section="${esc(f.folder_key)}" id="au-msg-pk-section-${idx}">
              <div class="au-msg-pk-section-head">
                <span class="au-msg-pk-label">${esc(label)}</span>
              </div>
              ${loading
                ? `<div class="au-msg-pk-section-loading">Loading…</div>`
                : items.length > 0
                  ? `<div class="au-msg-custom-grid">${items.map((em) => `<button type="button" class="au-msg-custom-tile" data-pick-emoji="${esc(em.id)}" aria-label="Insert emoji"><img src="${esc(em.url)}" alt="" loading="lazy" /></button>`).join('')}</div>`
                  : `<div class="au-msg-pk-section-loading">Empty set</div>`
              }
            </section>
          `;
        }).join('');
      }

      body.classList.add('is-emoji-mode');
      body.innerHTML = `
        <div class="au-msg-emoji-layout">
          ${stdRowHtml}
          ${charStripHtml}
          <div class="au-msg-pk-sections" id="au-msg-pk-sections">
            ${sectionsHtml}
          </div>
        </div>
      `;

      const stdRow = body.querySelector('.au-msg-std-row');
      if (stdRow) {
        stdRow.scrollLeft = emojiStdScrollLeft;
        stdRow.addEventListener('scroll', () => { emojiStdScrollLeft = stdRow.scrollLeft; }, { passive: true });
      }
      const charStrip = body.querySelector('.au-msg-char-strip');
      if (charStrip) {
        charStrip.scrollLeft = emojiCharsScrollLeft;
        charStrip.addEventListener('scroll', () => { emojiCharsScrollLeft = charStrip.scrollLeft; }, { passive: true });
      }
      const setActiveEmojiChip = (fk, revealInStrip = false) => {
        if (!fk) return;
        const folder = folders.find((x) => x.folder_key === fk);
        if (folder) state.activeEmojiFolder = folder;
        body.querySelectorAll('[data-jump-folder]').forEach((chip) => {
          const isMatch = chip.getAttribute('data-jump-folder') === fk;
          chip.classList.toggle('active', isMatch);
          if (isMatch && revealInStrip && charStrip) {
            const cLeft = chip.offsetLeft;
            const cRight = cLeft + chip.offsetWidth;
            if (cLeft < charStrip.scrollLeft + 4) {
              charStrip.scrollTo({ left: Math.max(0, cLeft - 8), behavior: 'smooth' });
            } else if (cRight > charStrip.scrollLeft + charStrip.clientWidth - 4) {
              charStrip.scrollTo({ left: Math.max(0, cRight - charStrip.clientWidth + 8), behavior: 'smooth' });
            }
          }
        });
        body.querySelectorAll('[data-pk-section]').forEach((sec) => {
          sec.classList.toggle('is-focused', sec.getAttribute('data-pk-section') === fk);
        });
      };

      const sectionsBox = body.querySelector('#au-msg-pk-sections');
      if (sectionsBox) {
        sectionsBox.scrollTop = emojiBodyScrollTop;
        let spyRaf = 0;
        sectionsBox.addEventListener('scroll', () => {
          emojiBodyScrollTop = sectionsBox.scrollTop;
          if (Date.now() < emojiSpySuppressUntil || spyRaf) return;
          spyRaf = requestAnimationFrame(() => {
            spyRaf = 0;
            if (!sectionsBox.isConnected) return;
            const secEls = Array.from(sectionsBox.querySelectorAll('[data-pk-section]'));
            if (!secEls.length) return;
            const atBottom = sectionsBox.scrollTop + sectionsBox.clientHeight >= sectionsBox.scrollHeight - 6;
            let matchedKey = secEls[0].getAttribute('data-pk-section');
            if (atBottom) {
              matchedKey = secEls[secEls.length - 1].getAttribute('data-pk-section');
            } else {
              const probeTop = sectionsBox.getBoundingClientRect().top + 16;
              for (const sec of secEls) {
                if (sec.getBoundingClientRect().top <= probeTop) {
                  matchedKey = sec.getAttribute('data-pk-section');
                } else {
                  break;
                }
              }
            }
            if (matchedKey && matchedKey !== state.activeEmojiFolder?.folder_key) {
              setActiveEmojiChip(matchedKey, true);
            }
          });
        }, { passive: true });
      }

      body.querySelectorAll('[data-jump-folder]').forEach((b) => {
        b.addEventListener('click', () => {
          const fk = b.getAttribute('data-jump-folder');
          const folder = folders.find((x) => x.folder_key === fk);
          if (!folder) return;
          setActiveEmojiChip(fk, true);
          const idx = b.getAttribute('data-section-idx');
          const target = body.querySelector(`#au-msg-pk-section-${idx}`);
          if (target && sectionsBox) {
            emojiSpySuppressUntil = Date.now() + 700;
            const boxRect = sectionsBox.getBoundingClientRect();
            const targetRect = target.getBoundingClientRect();
            const top = Math.max(0, Math.round(sectionsBox.scrollTop + (targetRect.top - boxRect.top) - 6));
            sectionsBox.scrollTo({ top, behavior: 'smooth' });
            emojiBodyScrollTop = top;
          }
          if (!emojiFolderItemsMap.has(fk)) loadAllEmojiFolderItems();
        });
      });
      body.querySelectorAll('[data-pick-emoji]').forEach((b) => {
        b.addEventListener('click', () => {
          insertTextAtCursor(`[emoji:${b.getAttribute('data-pick-emoji')}]`);
        });
      });
      body.querySelectorAll('[data-pick-unicode]').forEach((b) => {
        b.addEventListener('click', () => {
          insertTextAtCursor(b.getAttribute('data-pick-unicode'));
        });
      });
      return;
    }
    body.classList.remove('is-emoji-mode');

    // GIF Tab
    if (state.gifKeyPrompt) {
      body.innerHTML = `
        <div class="au-msg-gif-state">
          <b>Connect GIPHY for Live GIFs</b>
          <span>Enter your GIPHY API key to browse and send live GIFs. It is saved only on this device.</span>
          <div class="au-msg-api-key-box">
            <input id="au-msg-giphy-key-inp" type="password" placeholder="Paste GIPHY API key" value="${esc(getGiphyKey())}" />
            <button type="button" id="au-msg-giphy-key-save">Save</button>
          </div>
        </div>
      `;
      body.querySelector('#au-msg-giphy-key-save')?.addEventListener('click', () => {
        const val = body.querySelector('#au-msg-giphy-key-inp')?.value.trim() || '';
        try {
          if (val) localStorage.setItem(GIF_KEY_STORAGE, val);
          else localStorage.removeItem(GIF_KEY_STORAGE);
        } catch (_) {}
        state.gifKeyPrompt = false;
        loadGifs();
      });
      return;
    }
    if (state.gifLoading) {
      body.innerHTML = `<div class="au-msg-gif-grid">${Array.from({ length: 6 }, () => `<div class="au-msg-gif-skel"></div>`).join('')}</div>`;
      return;
    }
    if (state.gifError) {
      body.innerHTML = `<div class="au-msg-gif-state"><span>${esc(state.gifError)}</span></div>`;
      return;
    }
    body.innerHTML = `
      <div class="au-msg-gif-grid">
        ${state.gifItems.map((g) => {
          const isFav = gifFavs.some((f) => f.id === g.id);
          return `
            <div class="au-msg-gif-tile" data-send-gif="${esc(g.id)}">
              <img src="${esc(g.preview)}" alt="${esc(g.title)}" loading="lazy" />
              <button type="button" class="au-msg-gif-fav ${isFav ? 'on' : ''}" data-fav-gif="${esc(g.id)}" aria-label="Favorite GIF">${isFav ? '★' : '☆'}</button>
            </div>
          `;
        }).join('')}
      </div>
    `;
    body.querySelectorAll('[data-send-gif]').forEach((tile) => {
      tile.addEventListener('click', () => {
        const g = state.gifItems.find((x) => x.id === tile.getAttribute('data-send-gif'));
        if (g) sendGifItem(g);
      });
    });
    body.querySelectorAll('[data-fav-gif]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const g = state.gifItems.find((x) => x.id === btn.getAttribute('data-fav-gif'));
        if (g) toggleGifFav(g);
      });
    });
  }

  // -------------------------------------------------------------------------
  // BOTTOM SHEETS
  // -------------------------------------------------------------------------
  function openSheet(type) {
    state.sheet = type;
    const mask = rootEl?.querySelector('#au-msg-mask');
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (mask) mask.classList.add('open');
    if (sheet) sheet.classList.add('open');
    syncOverlayLayer();
  }

  function closeSheet() {
    state.sheet = null;
    state.sheetMsgId = null;
    const mask = rootEl?.querySelector('#au-msg-mask');
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (mask) mask.classList.remove('open');
    if (sheet) sheet.classList.remove('open');
    syncOverlayLayer();
  }

  function openNewMessageSheet() {
    openSheet('new');
    state.userSearchQuery = '';
    renderNewMessageSheet();
    fetchUsersForSheet('');
  }

  async function fetchUsersForSheet(q) {
    state.userSearchLoading = true;
    state.userSearchError = '';
    renderNewMessageResults();
    try {
      const res = await svc.searchUsers(q, 20);
      state.userSearchResults = Array.isArray(res?.users) ? res.users : [];
      state.userSearchResults.forEach(rememberProfile);
    } catch (err) {
      state.userSearchResults = [];
      const raw = String(err?.message || '');
      state.userSearchError = /search_dm_users|does not exist|schema cache|404/i.test(raw)
        ? 'DM backend is not installed yet. Run the DM SQL migration in Supabase.'
        : (raw || 'Unable to load users right now.');
    } finally {
      state.userSearchLoading = false;
      renderNewMessageResults();
    }
  }

  function renderNewMessageSheet() {
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (!sheet) return;
    sheet.innerHTML = `
      <div class="au-msg-sheet-handle"></div>
      <div class="au-msg-sheet-head">
        <div>
          <h3>New Message</h3>
          <p class="sub">Start a private 1-to-1 conversation</p>
        </div>
        <button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button>
      </div>
      <label class="au-msg-search" style="margin-bottom:10px;">
        ${ICONS.search}
        <input id="au-msg-user-search" type="search" placeholder="Search by username…" value="${esc(state.userSearchQuery)}" autocomplete="off" />
      </label>
      <div class="au-msg-sheet-list" id="au-msg-user-results"></div>
    `;
    sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
    const inp = sheet.querySelector('#au-msg-user-search');
    inp?.focus();
    inp?.addEventListener('input', () => {
      state.userSearchQuery = inp.value;
      if (userSearchTimer) clearTimeout(userSearchTimer);
      userSearchTimer = setTimeout(() => fetchUsersForSheet(inp.value.trim()), 220);
    });
    renderNewMessageResults();
  }

  function renderNewMessageResults() {
    const box = rootEl?.querySelector('#au-msg-user-results');
    if (!box) return;
    if (state.userSearchLoading) {
      box.innerHTML = `<div class="au-msg-empty-box" style="padding:18px;">Searching…</div>`;
      return;
    }
    if (state.userSearchError) {
      box.innerHTML = `<div class="au-msg-empty-box" style="padding:18px;">${esc(state.userSearchError)}</div>`;
      return;
    }
    if (!state.userSearchResults.length) {
      box.innerHTML = `<div class="au-msg-empty-box" style="padding:18px;">No matching users found.</div>`;
      return;
    }
    box.innerHTML = state.userSearchResults
      .map((u) => `
        <button type="button" class="au-msg-sheet-row" data-start-dm="${esc(u.id)}">
          ${renderAvatarHtml(u, 40, true)}
          <div style="min-width:0;text-align:left;">
            <div class="nm">${esc(u.username || 'Member')}</div>
            <div class="st ${u.presence?.is_online ? '' : 'off'}">${esc(formatLastSeen(u.presence))}</div>
          </div>
          <span class="au-msg-act-pill">Message</span>
        </button>
      `)
      .join('');
    box.querySelectorAll('[data-start-dm]').forEach((b) => {
      b.addEventListener('click', () => startDmWithUser(b.getAttribute('data-start-dm')));
    });
  }

  function openMessageSheet(msgId) {
    const m = state.messages.find((x) => x.id === msgId);
    if (!m || m.deleted_at) return;
    state.sheetMsgId = msgId;
    const isMine = m.sender_id === uid();
    const isBookmarked = bookmarks.includes(m.id);
    openSheet('msg');

    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (!sheet) return;
    sheet.innerHTML = `
      <div class="au-msg-sheet-handle"></div>
      <div class="au-msg-quick-rx-row">
        ${QUICK_REACTIONS.map((em) => `<button type="button" class="au-msg-quick-rx-btn" data-qrx="${esc(em)}">${esc(em)}</button>`).join('')}
        <button type="button" class="au-msg-quick-rx-btn plus" id="au-msg-more-rx" aria-label="More reactions">${ICONS.smile}</button>
      </div>
      <div class="au-msg-group">
        <button type="button" class="au-msg-mrow" id="au-msg-act-reply">${ICONS.reply}<span>Reply</span></button>
        ${isMine && (m.message_type === 'text' || m.message_type === 'emoji') ? `<button type="button" class="au-msg-mrow" id="au-msg-act-edit">${ICONS.edit}<span>Edit message</span></button>` : ''}
        ${m.content ? `<button type="button" class="au-msg-mrow" id="au-msg-act-copy">${ICONS.copy}<span>Copy text</span></button>` : ''}
        <button type="button" class="au-msg-mrow ${m.pinned_at ? 'active' : ''}" id="au-msg-act-pin">${ICONS.pin}<span>${m.pinned_at ? 'Unpin message' : 'Pin message'}</span></button>
        <button type="button" class="au-msg-mrow ${isBookmarked ? 'active' : ''}" id="au-msg-act-save">${ICONS.bookmark}<span>${isBookmarked ? 'Remove bookmark' : 'Bookmark message'}</span></button>
      </div>
      <div class="au-msg-group">
        ${!isMine ? `<button type="button" class="au-msg-mrow danger" id="au-msg-act-report">${ICONS.flag}<span>Report message</span></button>` : ''}
      </div>
      ${isMine ? `
        <div class="au-msg-group">
          <button type="button" class="au-msg-mrow danger" id="au-msg-act-delete">${ICONS.trash}<span>Unsend message</span></button>
        </div>
      ` : ''}
    `;

    sheet.querySelectorAll('[data-qrx]').forEach((b) => {
      b.addEventListener('click', () => {
        const em = b.getAttribute('data-qrx');
        closeSheet();
        handleReactionToggle(msgId, em);
      });
    });
    sheet.querySelector('#au-msg-more-rx')?.addEventListener('click', () => {
      closeSheet();
      const extra = UNICODE_EMOJIS[Math.floor(Math.random() * 12)];
      handleReactionToggle(msgId, extra);
    });
    sheet.querySelector('#au-msg-act-reply')?.addEventListener('click', () => {
      state.replyTo = m;
      state.editingMsg = null;
      closeSheet();
      renderComposerBar();
      rootEl?.querySelector('#au-msg-input')?.focus();
    });
    sheet.querySelector('#au-msg-act-edit')?.addEventListener('click', () => {
      state.editingMsg = m;
      state.replyTo = null;
      closeSheet();
      renderComposerBar();
      const inp = rootEl?.querySelector('#au-msg-input');
      if (inp) { inp.value = m.content || ''; inp.focus(); autoSizeTextarea(inp); }
    });
    sheet.querySelector('#au-msg-act-copy')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(m.content || ''); showLocalToast('Copied'); } catch (_) {}
      closeSheet();
    });
    sheet.querySelector('#au-msg-act-pin')?.addEventListener('click', () => {
      closeSheet();
      handleTogglePin(msgId);
    });
    sheet.querySelector('#au-msg-act-save')?.addEventListener('click', () => {
      if (bookmarks.includes(msgId)) bookmarks = bookmarks.filter((x) => x !== msgId);
      else bookmarks = [...bookmarks, msgId].slice(-100);
      writeJsonStorage(BOOKMARKS_KEY, bookmarks);
      closeSheet();
      showLocalToast(isBookmarked ? 'Bookmark removed' : 'Message bookmarked');
    });
    sheet.querySelector('#au-msg-act-report')?.addEventListener('click', () => {
      openReportSheet({ userId: m.sender_id, messageId: m.id, label: 'Report message' });
    });
    sheet.querySelector('#au-msg-act-delete')?.addEventListener('click', () => {
      closeSheet();
      handleDeleteMessage(msgId);
    });
  }

  function openChatOptionsSheet() {
    if (!state.activeConv) return;
    const c = state.activeConv;
    const muted = isMutedNow(c.muted_until);
    const archived = Boolean(c.archived_at);
    const pinned = Boolean(c.pinned_at);
    const isBlocked = Boolean(c.peer?.is_blocked_by_me);
    openSheet('chatOpts');
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (!sheet) return;
    sheet.innerHTML = `
      <div class="au-msg-sheet-handle"></div>
      <div class="au-msg-sheet-head">
        <div>
          <h3>${esc(getPeerDisplayName(c.peer))}</h3>
          <p class="sub">Conversation settings</p>
        </div>
        <button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button>
      </div>
      <div class="au-msg-sheet-list">
        <div class="au-msg-group">
          <button type="button" class="au-msg-mrow ${pinned ? 'active' : ''}" id="au-opt-pin">${ICONS.pin}<span>${pinned ? 'Unpin conversation' : 'Pin conversation'}</span></button>
          <button type="button" class="au-msg-mrow ${muted ? 'active' : ''}" id="au-opt-mute">${muted ? ICONS.bell : ICONS.bellOff}<span>${muted ? 'Unmute notifications' : 'Mute notifications'}</span></button>
          <button type="button" class="au-msg-mrow" id="au-opt-archive">${ICONS.archive}<span>${archived ? 'Unarchive conversation' : 'Archive conversation'}</span></button>
          <button type="button" class="au-msg-mrow" id="au-opt-unread">${ICONS.mail}<span>Mark as unread</span></button>
          <button type="button" class="au-msg-mrow" id="au-opt-media">${ICONS.image}<span>Browse media &amp; links</span></button>
        </div>
        <div class="au-msg-group">
          <button type="button" class="au-msg-mrow" id="au-opt-verify">${ICONS.shield}<span>Verify security code</span></button>
          <button type="button" class="au-msg-mrow" id="au-opt-devices">${ICONS.lock}<span>Linked devices &amp; backup</span></button>
          <button type="button" class="au-msg-mrow" id="au-opt-privacy">${ICONS.gear}<span>Privacy settings</span></button>
        </div>
        <div class="au-msg-group">
          <button type="button" class="au-msg-mrow danger" id="au-opt-block">${ICONS.block}<span>${isBlocked ? 'Unblock user' : 'Block user'}</span></button>
          <button type="button" class="au-msg-mrow danger" id="au-opt-report">${ICONS.flag}<span>Report user</span></button>
          <button type="button" class="au-msg-mrow danger" id="au-opt-clear">${ICONS.trash}<span>Clear chat history for me</span></button>
          <button type="button" class="au-msg-mrow danger" id="au-opt-del">${ICONS.trash}<span>Delete from my inbox</span></button>
        </div>
      </div>
    `;
    sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
    sheet.querySelector('#au-opt-pin')?.addEventListener('click', async () => {
      closeSheet();
      await svc.updateParticipantState({ conversationId: c.id, pinned: !pinned });
      c.pinned_at = !pinned ? new Date().toISOString() : null;
      showLocalToast(!pinned ? 'Conversation pinned' : 'Unpinned');
      loadInbox(true);
    });
    sheet.querySelector('#au-opt-mute')?.addEventListener('click', async () => {
      closeSheet();
      await svc.updateParticipantState({ conversationId: c.id, muteMinutes: muted ? 0 : -1 });
      c.muted_until = muted ? null : new Date(Date.now() + 100 * 365 * 86400_000).toISOString();
      renderChatHeader();
      showLocalToast(muted ? 'Unmuted' : 'Muted');
    });
    sheet.querySelector('#au-opt-archive')?.addEventListener('click', async () => {
      closeSheet();
      await svc.updateParticipantState({ conversationId: c.id, archived: !archived });
      c.archived_at = !archived ? new Date().toISOString() : null;
      showLocalToast(!archived ? 'Archived' : 'Restored from archive');
      loadInbox(true);
    });
    sheet.querySelector('#au-opt-unread')?.addEventListener('click', async () => {
      closeSheet();
      await svc.updateParticipantState({ conversationId: c.id, manualUnread: true });
      closeConversation();
    });
    sheet.querySelector('#au-opt-media')?.addEventListener('click', () => {
      closeSheet();
      state.chatSearchOpen = true;
      state.mediaFilter = 'image';
      renderChatSearchBar();
      loadMessagesPage({ reset: true });
    });
    sheet.querySelector('#au-opt-verify')?.addEventListener('click', () => openSafetyNumberSheet());
    sheet.querySelector('#au-opt-devices')?.addEventListener('click', () => openE2eeDevicesSheet());
    sheet.querySelector('#au-opt-privacy')?.addEventListener('click', () => openPrivacySheet());
    sheet.querySelector('#au-opt-block')?.addEventListener('click', async () => {
      closeSheet();
      try {
        await svc.toggleBlockUser(c.peer.id);
        c.peer.is_blocked_by_me = !isBlocked;
        showLocalToast(isBlocked ? 'User unblocked' : 'User blocked');
        loadInbox(true);
      } catch (err) {
        showLocalToast(err?.message || 'Action failed.');
      }
    });
    sheet.querySelector('#au-opt-report')?.addEventListener('click', () => {
      openReportSheet({ userId: c.peer.id, messageId: null, label: `Report ${getPeerDisplayName(c.peer)}` });
    });
    sheet.querySelector('#au-opt-clear')?.addEventListener('click', async () => {
      closeSheet();
      await svc.updateParticipantState({ conversationId: c.id, clearHistory: true });
      state.messages = [];
      renderMessagesList();
      showLocalToast('History cleared for you');
      loadInbox(true);
    });
    sheet.querySelector('#au-opt-del')?.addEventListener('click', async () => {
      closeSheet();
      await svc.updateParticipantState({ conversationId: c.id, deleteFromInbox: true });
      showLocalToast('Deleted from your inbox');
      closeConversation();
    });
  }

  async function openSafetyNumberSheet() {
    if (!state.activeConv?.peer?.id) return;
    const peer = state.activeConv.peer;
    openSheet('verify');
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (!sheet) return;
    sheet.innerHTML = `<div class="au-msg-sheet-handle"></div><div class="au-msg-empty-box">Computing security code…</div>`;
    try {
      const info = await e2ee.computeSafetyNumber(peer.id);
      const grid = info.groups.map((g) => `<span style="font-family:monospace;font-size:15px;letter-spacing:1px;padding:6px 8px;border-radius:8px;background:var(--m-surface-2);border:1px solid var(--m-border);text-align:center;">${esc(g)}</span>`).join('');
      sheet.innerHTML = `
        <div class="au-msg-sheet-handle"></div>
        <div class="au-msg-sheet-head">
          <div>
            <h3>Security Code</h3>
            <p class="sub">Compare with ${esc(getPeerDisplayName(peer))} out-of-band</p>
          </div>
          <button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button>
        </div>
        <div class="au-msg-sheet-list" style="gap:12px;">
          ${info.hasKeyChange ? `<div style="padding:10px 12px;border-radius:10px;background:rgba(255,159,67,0.14);border:1px solid rgba(255,159,67,0.45);font-size:12px;line-height:1.45;"><b>Security code changed.</b> ${esc(getPeerDisplayName(peer))} registered a new device key. Verify this code before sending sensitive messages.</div>` : ''}
          ${info.peerDevices.length === 0 ? `<div class="au-msg-empty-box">${esc(getPeerDisplayName(peer))} has not enabled end-to-end encryption on any active device yet.</div>` : `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:4px 0;">${grid}</div>`}
          <div style="font-size:12px;opacity:0.75;line-height:1.45;">
            Status: <b>${info.verified ? 'Verified' : info.peerDevices.length ? 'Not yet verified' : 'Pending peer setup'}</b> · ${info.peerDevices.length} peer device${info.peerDevices.length === 1 ? '' : 's'} · ${info.myDeviceCount} of your devices.<br/>
            Historical messages sent before encryption remain labeled <i>unencrypted</i>. Images, GIFs, and anime cards are not yet encrypted in this phase.
          </div>
          ${info.peerDevices.length ? `<button type="button" class="au-msg-btn au-msg-btn-gold" id="au-verify-mark-btn" style="width:100%;">${info.verified ? 'Re-verify security code' : 'Mark as verified'}</button>` : ''}
        </div>
      `;
      sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
      sheet.querySelector('#au-verify-mark-btn')?.addEventListener('click', async () => {
        await e2ee.markPeerVerified(peer.id, info.peerDevices);
        e2eeWarnings.delete(peer.id);
        renderChatHeader();
        showLocalToast('Security code verified');
        closeSheet();
      });
    } catch (err) {
      const diag = formatE2eeError(err);
      sheet.innerHTML = `
        <div class="au-msg-sheet-handle"></div>
        <div class="au-msg-sheet-head">
          <div>
            <h3>Encryption Unavailable</h3>
            <p class="sub">Setup required before verifying codes</p>
          </div>
          <button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button>
        </div>
        <div class="au-msg-sheet-list" style="gap:10px;">
          <div style="padding:10px 12px;border-radius:10px;background:rgba(255,159,67,0.14);border:1px solid rgba(255,159,67,0.45);font-size:12px;line-height:1.45;">${esc(diag)}</div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="au-msg-btn au-msg-btn-gold" id="au-verify-retry-btn" style="flex:1;">Retry</button>
            <button type="button" class="au-msg-btn au-msg-btn-ghost" id="au-verify-devices-btn" style="flex:1;">Devices &amp; setup</button>
          </div>
        </div>
      `;
      sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
      sheet.querySelector('#au-verify-retry-btn')?.addEventListener('click', () => openSafetyNumberSheet());
      sheet.querySelector('#au-verify-devices-btn')?.addEventListener('click', () => openE2eeDevicesSheet());
    }
  }

  async function openE2eeDevicesSheet() {
    openSheet('devices');
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (!sheet) return;
    sheet.innerHTML = `<div class="au-msg-sheet-handle"></div><div class="au-msg-empty-box">Loading encryption devices…</div>`;
    try {
      let initErr = null;
      try {
        await e2ee.ensureReady();
      } catch (err) {
        initErr = err;
      }
      const st = e2ee.getStatus();
      const res = await e2ee.getMyDevices();
      const myDevId = e2ee.getCurrentDevice()?.id || null;
      const list = Array.isArray(res?.devices) ? res.devices : [];
      const diagBanner = initErr || st.status !== 'ready'
        ? `<div style="padding:10px 12px;border-radius:10px;background:rgba(255,159,67,0.14);border:1px solid rgba(255,159,67,0.45);font-size:12px;line-height:1.45;"><b>Status: ${esc(st.status)}</b><br/>${esc(formatE2eeError(initErr || st.error))}</div>`
        : '';
      sheet.innerHTML = `
        <div class="au-msg-sheet-handle"></div>
        <div class="au-msg-sheet-head">
          <div>
            <h3>Encryption &amp; Devices</h3>
            <p class="sub">Manage linked devices and zero-knowledge key backup</p>
          </div>
          <button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button>
        </div>
        <div class="au-msg-sheet-list" style="gap:10px;">
          ${diagBanner}
          <div class="au-msg-group">
            ${list.length === 0 ? `<div class="au-msg-empty-box">No devices registered yet.</div>` : list.map((d) => `
              <div class="au-msg-sheet-row" style="justify-content:space-between;align-items:center;">
                <div>
                  <div class="nm">${esc(d.device_label || d.platform)}${d.id === myDevId ? ' · This device' : ''}</div>
                  <div class="st off">${d.is_active ? `Active · ${Number(d.prekey_count || 0)} prekeys` : 'Revoked'}</div>
                </div>
                ${d.is_active ? `<button type="button" class="au-msg-btn au-msg-btn-danger" data-revoke-dev="${esc(d.id)}">Revoke</button>` : ''}
              </div>
            `).join('')}
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:var(--m-surface-2);border:1px solid var(--m-border);display:flex;flex-direction:column;gap:8px;">
            <b style="font-size:13px;">Encrypted recovery backup (optional)</b>
            <small style="opacity:0.75;line-height:1.4;">Encrypted on this device with your passphrase before upload. We cannot recover your keys or decrypt backups without it. If you lose your device without a backup, older encrypted messages cannot be recovered.</small>
            <input id="au-e2ee-backup-pw" type="password" placeholder="Passphrase (min 12 characters)" autocomplete="new-password" style="background:var(--m-surface);color:var(--m-text);border:1px solid var(--m-border);border-radius:8px;padding:8px 10px;font-size:13px;" />
            <div style="display:flex;gap:8px;">
              <button type="button" class="au-msg-btn au-msg-btn-gold" id="au-e2ee-backup-save" style="flex:1;">Save backup</button>
              <button type="button" class="au-msg-btn au-msg-btn-ghost" id="au-e2ee-backup-restore" style="flex:1;">Restore backup</button>
            </div>
          </div>
          <small style="opacity:0.65;font-size:11px;line-height:1.4;">Private keys stay in this browser’s IndexedDB and are never uploaded in plaintext. Note: browser storage protects against server-side access, not against a compromised device or malicious script execution.</small>
        </div>
      `;
      sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
      sheet.querySelectorAll('[data-revoke-dev]').forEach((b) => {
        b.addEventListener('click', async () => {
          const id = b.getAttribute('data-revoke-dev');
          if (!id) return;
          if (!confirm('Revoke this device? It will no longer receive future encrypted messages.')) return;
          try {
            await e2ee.revokeDevice(id);
            showLocalToast('Device revoked');
            openE2eeDevicesSheet();
          } catch (err) {
            showLocalToast(err?.message || 'Could not revoke device.');
          }
        });
      });
      sheet.querySelector('#au-e2ee-backup-save')?.addEventListener('click', async () => {
        const pw = sheet.querySelector('#au-e2ee-backup-pw')?.value || '';
        try {
          await e2ee.createRecoveryBackup(pw);
          showLocalToast('Encrypted recovery backup saved');
        } catch (err) {
          showLocalToast(err?.message || 'Could not save backup.');
        }
      });
      sheet.querySelector('#au-e2ee-backup-restore')?.addEventListener('click', async () => {
        const pw = sheet.querySelector('#au-e2ee-backup-pw')?.value || '';
        try {
          await e2ee.restoreRecoveryBackup(pw);
          showLocalToast('Keys restored from encrypted backup');
          openE2eeDevicesSheet();
        } catch (err) {
          showLocalToast(err?.message || 'Could not restore backup.');
        }
      });
    } catch (err) {
      const diag = formatE2eeError(err);
      sheet.innerHTML = `
        <div class="au-msg-sheet-handle"></div>
        <div class="au-msg-sheet-head">
          <div>
            <h3>Encryption &amp; Devices</h3>
            <p class="sub">Setup required</p>
          </div>
          <button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button>
        </div>
        <div class="au-msg-sheet-list" style="gap:10px;">
          <div style="padding:10px 12px;border-radius:10px;background:rgba(255,159,67,0.14);border:1px solid rgba(255,159,67,0.45);font-size:12px;line-height:1.45;">${esc(diag)}</div>
          <button type="button" class="au-msg-btn au-msg-btn-gold" id="au-e2ee-retry-btn" style="width:100%;">Retry initialization</button>
        </div>
      `;
      sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
      sheet.querySelector('#au-e2ee-retry-btn')?.addEventListener('click', () => openE2eeDevicesSheet());
    }
  }

  async function openPrivacySheet() {
    openSheet('privacy');
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (!sheet) return;
    sheet.innerHTML = `<div class="au-msg-sheet-handle"></div><div class="au-msg-empty-box">Loading privacy settings…</div>`;
    try {
      state.privacy = await svc.getPrivacySettings();
    } catch (_) {
      state.privacy = { dm_permission: 'everyone', show_online_status: true, show_last_seen: true, show_read_receipts: true, show_typing_indicator: true };
    }
    const p = state.privacy;
    sheet.innerHTML = `
      <div class="au-msg-sheet-handle"></div>
      <div class="au-msg-sheet-head">
        <div>
          <h3>Privacy &amp; Messages</h3>
          <p class="sub">Choose who can reach you and what others see</p>
        </div>
        <button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button>
      </div>
      <div class="au-msg-sheet-list">
        <div class="au-msg-toggle-row">
          <div><b>Who can message me</b><small>${p.dm_permission === 'everyone' ? 'Anyone on Anime Universe' : p.dm_permission === 'requests' ? 'Move new chats to Requests' : 'Nobody (DMs paused)'}</small></div>
          <select id="au-priv-perm" style="background:var(--m-surface-2);color:var(--m-text);border:1px solid var(--m-border);border-radius:8px;padding:6px 8px;font-size:12px;">
            <option value="everyone" ${p.dm_permission === 'everyone' ? 'selected' : ''}>Everyone</option>
            <option value="requests" ${p.dm_permission === 'requests' ? 'selected' : ''}>Requests</option>
            <option value="none" ${p.dm_permission === 'none' ? 'selected' : ''}>Nobody</option>
          </select>
        </div>
        <label class="au-msg-toggle-row"><div><b>Online status</b><small>Show active green dot</small></div><input class="au-msg-switch" type="checkbox" data-priv-key="show_online_status" ${p.show_online_status ? 'checked' : ''} /></label>
        <label class="au-msg-toggle-row"><div><b>Last seen</b><small>Share when you were last active</small></div><input class="au-msg-switch" type="checkbox" data-priv-key="show_last_seen" ${p.show_last_seen ? 'checked' : ''} /></label>
        <label class="au-msg-toggle-row"><div><b>Read receipts</b><small>Mutual ✓✓ seen indicators</small></div><input class="au-msg-switch" type="checkbox" data-priv-key="show_read_receipts" ${p.show_read_receipts ? 'checked' : ''} /></label>
        <label class="au-msg-toggle-row"><div><b>Typing indicator</b><small>Show when you are typing</small></div><input class="au-msg-switch" type="checkbox" data-priv-key="show_typing_indicator" ${p.show_typing_indicator ? 'checked' : ''} /></label>
      </div>
    `;
    sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
    const save = async (patch) => {
      try {
        state.privacy = await svc.updatePrivacySettings(patch);
        showLocalToast('Privacy saved');
      } catch (err) {
        showLocalToast(err?.message || 'Could not save privacy setting.');
      }
    };
    sheet.querySelector('#au-priv-perm')?.addEventListener('change', (e) => save({ dm_permission: e.target.value }));
    sheet.querySelectorAll('[data-priv-key]').forEach((inp) => {
      inp.addEventListener('change', () => save({ [inp.getAttribute('data-priv-key')]: inp.checked }));
    });
  }

  function openReactorsSheet(msgId) {
    const m = state.messages.find((x) => x.id === msgId);
    if (!m || !Array.isArray(m.reactions) || !m.reactions.length) return;
    openSheet('reactors');
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (!sheet) return;
    sheet.innerHTML = `
      <div class="au-msg-sheet-handle"></div>
      <div class="au-msg-sheet-head"><h3>Reactions</h3><button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button></div>
      <div class="au-msg-sheet-list">
        ${m.reactions.map((r) => {
          const names = (r.users || []).map((id) => id === uid() ? 'You' : (profileCache.get(id)?.username || getPeerDisplayName(state.activeConv?.peer))).join(', ');
          return `<div class="au-msg-sheet-row"><span style="font-size:20px;">${esc(r.emoji)}</span><div><div class="nm">${esc(names)}</div><div class="st off">${r.count} ${r.count === 1 ? 'reaction' : 'reactions'}</div></div></div>`;
        }).join('')}
      </div>
    `;
    sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
  }

  function openReportSheet(target) {
    state.reportTarget = target;
    openSheet('report');
    const sheet = rootEl?.querySelector('#au-msg-sheet');
    if (!sheet) return;
    sheet.innerHTML = `
      <div class="au-msg-sheet-handle"></div>
      <div class="au-msg-sheet-head">
        <div><h3>${esc(target.label || 'Report')}</h3><p class="sub">Select a reason for moderation review</p></div>
        <button type="button" class="au-msg-pk-close" id="au-msg-sheet-x">&times;</button>
      </div>
      <div class="au-msg-sheet-list">
        ${target.messageId ? `<small style="opacity:0.75;line-height:1.4;padding:0 4px 6px;">Encrypted message contents are never visible to moderators automatically. Submitting a report sends only the reason and metadata you choose.</small>` : ''}
        <div class="au-msg-group">
          ${REPORT_REASONS.map((reason) => `<button type="button" class="au-msg-mrow" data-report-reason="${esc(reason)}">${ICONS.flag}<span>${esc(reason)}</span></button>`).join('')}
        </div>
      </div>
    `;
    sheet.querySelector('#au-msg-sheet-x')?.addEventListener('click', () => closeSheet());
    sheet.querySelectorAll('[data-report-reason]').forEach((b) => {
      b.addEventListener('click', async () => {
        const reason = b.getAttribute('data-report-reason');
        closeSheet();
        try {
          await svc.report({ reportedUserId: target.userId, messageId: target.messageId, reason });
          showLocalToast('Report submitted. Thank you.');
        } catch (err) {
          showLocalToast(err?.message || 'Could not submit report.');
        }
      });
    });
  }

  function renderLightbox() {
    const slot = rootEl?.querySelector('#au-msg-lightbox-slot');
    if (!slot) return;
    if (!state.lightboxUrl || !isSafeHttpsUrl(state.lightboxUrl)) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `
      <div class="au-msg-lightbox" id="au-msg-lb">
        <button type="button" class="au-msg-lightbox-close" id="au-msg-lb-close" aria-label="Close image">&times;</button>
        <img src="${esc(state.lightboxUrl)}" alt="Preview" />
      </div>
    `;
    slot.querySelector('#au-msg-lb-close')?.addEventListener('click', () => { state.lightboxUrl = ''; renderLightbox(); });
    slot.querySelector('#au-msg-lb')?.addEventListener('click', (e) => {
      if (e.target.id === 'au-msg-lb') { state.lightboxUrl = ''; renderLightbox(); }
    });
  }

  function renderToast() {
    const slot = rootEl?.querySelector('#au-msg-toast-slot');
    if (!slot) return;
    slot.innerHTML = state.toastText ? `<div class="au-msg-toast">${esc(state.toastText)}</div>` : '';
  }

  // -------------------------------------------------------------------------
  // PUBLIC CONTROLLER API
  // -------------------------------------------------------------------------
  return {
    mount(el, cbs = {}) {
      rootEl = el;
      callbacks = cbs || {};
      mounted = true;
      renderShell();
      if (uid()) {
        e2ee.ensureReady().catch(() => {});
        ensureRealtimeConnected();
        loadInbox(state.inboxLoadedOnce);
        svc.getPrivacySettings().then((p) => { state.privacy = p; }).catch(() => {});
        if (!visibilityBound) {
          visibilityBound = () => {
            if (uid()) svc.updatePresence(document.visibilityState === 'visible');
          };
          document.addEventListener('visibilitychange', visibilityBound);
        }
      }
      if (cbs.targetUser) {
        openDmWithUser(cbs.targetUser);
      } else if (cbs.targetConversationId) {
        openConversationById(cbs.targetConversationId);
      }
    },

    unmount() {
      cleanupDmViewportSync();
      mounted = false;
      clearPendingUpload();
      leaveTypingTopic();
      if (longPressTimer) clearTimeout(longPressTimer);
      if (typeof document !== 'undefined') {
        document.documentElement.classList.remove('au-dm-chat-open', 'au-dm-keyboard-open');
        document.body.classList.remove('au-dm-chat-open', 'au-dm-keyboard-open');
      }
      rootEl = null;
    },

    initBackgroundUnread(cb) {
      if (cb) callbacks.onUnreadChange = cb;
      if (!uid()) return;
      ensureRealtimeConnected();
      loadInbox(true);
    },

    openConversationById,
    openDmWithUser,

    disconnect() {
      cleanupDmViewportSync();
      disconnectRealtime();
      if (visibilityBound) {
        document.removeEventListener('visibilitychange', visibilityBound);
        visibilityBound = null;
      }
      state.activeConvId = null;
      state.activeConv = null;
      state.messages = [];
      state.conversations = [];
      state.requests = [];
      state.totalUnread = 0;
      state.inboxLoadedOnce = false;
      if (typeof document !== 'undefined') {
        document.documentElement.classList.remove('au-dm-chat-open', 'au-dm-keyboard-open');
        document.body.classList.remove('au-dm-chat-open', 'au-dm-keyboard-open');
      }
      emitUnread();
    },

    getUnreadCount() {
      return Math.max(0, Number(state.totalUnread || 0)) + state.requests.length;
    }
  };
}
