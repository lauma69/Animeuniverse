// ============================================================================
// ANIME UNIVERSE — Unified Feed Coordinator (Reels + Global Feed Chat)
// Connects Reels and Feed Chat seamlessly with preserved sub-section state,
// instant switching without reloads, and integrated Reel-to-Chat sharing.
// ============================================================================

import { createFeedReelsController, sanitizeReelThumbUrl } from './feed-reels.js?v=2.99.66';
import { createFeedChatController } from './feed-chat.js?v=2.99.72';
import { createMessagesController } from './messages.js?v=2.99.73';

const SUBTAB_STORAGE_KEY = 'au_feed_active_subtab';

export function createUnifiedFeed(bridge) {
  let activeSubTab = 'chat';

  let mountedRoot = null;
  let shareDraft = null; // { type: 'reel', reel } | { type: 'anime', anime }
  let shareDmList = [];
  let shareDmLoading = false;
  let shareDmQuery = '';
  let shareDmResults = [];
  let shareDmSearchTimer = null;
  let shareSentTargets = new Set();
  let shareSendingTargets = new Set();
  let shareCloseTimer = null;
  let pendingRefreshOnMount = false;
  let unreadCount = 0;
  let generalUnreadCount = 0;
  let dmUnreadCount = 0;
  let chatViewMode = 'inbox'; // 'inbox' | 'general'

  const reelsCtrl = createFeedReelsController(bridge);
  const chatCtrl = createFeedChatController(bridge);
  const dmCtrl = createMessagesController(bridge);

  function esc(v) {
    return bridge.escapeHtml(String(v ?? ''));
  }

  function saveSubTab(tab) {
    activeSubTab = tab === 'chat' ? 'chat' : 'reels';
    try { sessionStorage.setItem(SUBTAB_STORAGE_KEY, activeSubTab); } catch (_) {}
  }

  function syncCombinedUnread() {
    updateUnreadIndicators(Math.max(0, generalUnreadCount) + Math.max(0, dmUnreadCount));
  }

  function updateGeneralUnread(count) {
    generalUnreadCount = Math.max(0, Number(count || 0));
    syncCombinedUnread();
  }

  function updateDmUnread(count) {
    dmUnreadCount = Math.max(0, Number(count || 0));
    syncCombinedUnread();
  }

  function updateUnreadIndicators(count) {
    unreadCount = Math.max(0, Number(count || 0));
    const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
    const badgeDisplay = unreadCount > 0 ? 'inline-flex' : 'none';
    // Update all in-Feed Chat badges (topbar Chat header & Reels bottom indicator)
    if (mountedRoot) {
      mountedRoot.querySelectorAll('[data-feed-chat-badge]').forEach((badge) => {
        badge.textContent = badgeText;
        badge.style.display = badgeDisplay;
      });
    }
    // Update main Anime Universe navigation badges for Feed tab
    document.querySelectorAll('[data-feed-nav-badge]').forEach((el) => {
      el.textContent = badgeText;
      el.style.display = badgeDisplay;
    });
    if (typeof bridge.onFeedUnreadChange === 'function') {
      bridge.onFeedUnreadChange(unreadCount);
    }
  }

  function switchSubTab(nextTab, opts = {}) {
    const normalized = nextTab === 'chat' ? 'chat' : 'reels';
    saveSubTab(normalized);
    if (typeof bridge.onSubTabChange === 'function') {
      bridge.onSubTabChange(activeSubTab);
    }
    if (!mountedRoot) return;

    mountedRoot.classList.toggle('is-reels-mode', activeSubTab === 'reels');
    mountedRoot.classList.toggle('is-chat-mode', activeSubTab === 'chat');
    if (opts.chatView === 'general' || opts.targetMessageId || opts.focusComposer) {
      chatViewMode = 'general';
    } else if (opts.chatView === 'inbox' || opts.targetConversationId || opts.targetUser) {
      chatViewMode = 'inbox';
    }
    mountedRoot.classList.toggle('is-dm-inbox-mode', activeSubTab === 'chat' && chatViewMode === 'inbox');

    mountedRoot.querySelectorAll('[data-feed-subtab]').forEach((btn) => {
      const isAct = btn.getAttribute('data-feed-subtab') === activeSubTab;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });

    const reelsPane = mountedRoot.querySelector('#au-feed-pane-reels');
    const chatPane = mountedRoot.querySelector('#au-feed-pane-chat');
    if (reelsPane) reelsPane.classList.toggle('is-active', activeSubTab === 'reels');
    if (chatPane) chatPane.classList.toggle('is-active', activeSubTab === 'chat');

    if (activeSubTab === 'reels') {
      chatCtrl.unmount();
      dmCtrl.unmount();
      if (!opts.keepReturnContext) {
        reelsCtrl.setOpenedFromChat(false);
      }
      if (reelsPane) {
        reelsCtrl.mount(reelsPane, {
          forceRefresh: Boolean(opts.forceRefresh),
          onShare: (reel) => openShareSheet(reel),
          onReturnToChat: () => switchSubTab('chat', { preserveScroll: true }),
          onOpenFeedChat: () => switchSubTab('chat', { chatView: 'inbox' }),
          onSwitchSubTab: (tab) =>
            switchSubTab(
              tab,
              tab === 'chat'
                ? { preserveScroll: true }
                : activeSubTab === 'reels'
                  ? { forceRefresh: true }
                  : {}
            ),
          getUnreadCount: () => unreadCount,
          hasFeedTagUnread: () => Boolean(typeof bridge.hasFeedTagUnread === 'function' && bridge.hasFeedTagUnread())
        });
      }
      updateUnreadIndicators(unreadCount);
    } else {
      reelsCtrl.pause();
      if (opts.chatView === 'general' || opts.targetMessageId || opts.focusComposer) {
        chatViewMode = 'general';
      } else if (opts.chatView === 'inbox' || opts.targetConversationId || opts.targetUser) {
        chatViewMode = 'inbox';
      }
      if (chatPane) {
        if (chatViewMode === 'general') {
          dmCtrl.unmount();
          chatCtrl.mount(chatPane, {
            targetMessageId: opts.targetMessageId || null,
            preserveScroll: Boolean(opts.preserveScroll),
            onBackToMessages: () => switchSubTab('chat', { chatView: 'inbox' }),
            onMessageUser: (targetUser) => switchSubTab('chat', { chatView: 'inbox', targetUser }),
            onOpenReel: (reelMeta) => {
              saveSubTab('reels');
              reelsCtrl.openSpecificReel(reelMeta, true);
              switchSubTab('reels', { keepReturnContext: true });
            },
            onUnreadChange: updateGeneralUnread
          });
        } else {
          chatCtrl.unmount();
          dmCtrl.mount(chatPane, {
            targetConversationId: opts.targetConversationId || null,
            targetUser: opts.targetUser || null,
            getGeneralUnreadCount: () => generalUnreadCount,
            onOpenGeneral: () => switchSubTab('chat', { chatView: 'general', preserveScroll: true }),
            onOpenReels: () => switchSubTab('reels', {}),
            onUnreadChange: updateDmUnread
          });
        }
      }
    }
    if (opts.focusComposer && activeSubTab === 'chat' && chatViewMode === 'general') {
      setTimeout(() => {
        const inp = mountedRoot?.querySelector('#au-feed-chat-input');
        if (inp) {
          try { inp.focus({ preventScroll: true }); } catch (_) { inp.focus(); }
        }
      }, 60);
    }
  }

  function clearShareCloseTimer() {
    if (shareCloseTimer) {
      clearTimeout(shareCloseTimer);
      shareCloseTimer = null;
    }
  }

  function getSharePortalSlot() {
    let slot = document.getElementById('au-global-share-modal-slot');
    if (!slot) {
      slot = document.createElement('div');
      slot.id = 'au-global-share-modal-slot';
      document.body.appendChild(slot);
    }
    return slot;
  }

  async function loadShareDmList() {
    shareDmLoading = true;
    renderShareModal();
    try {
      shareDmList = await dmCtrl.getShareDestinations();
    } catch (_) {
      shareDmList = [];
    }
    shareDmLoading = false;
    renderShareModal();
  }

  function openUnifiedShareSheet(draft) {
    if (!bridge.getSession()?.userId) {
      bridge.showToast('Sign in to share in Chat or DMs.', true);
      return;
    }
    if (!draft || !draft.type) return;
    clearShareCloseTimer();
    shareDraft = draft;
    shareDmQuery = '';
    shareDmResults = [];
    shareSentTargets = new Set();
    shareSendingTargets = new Set();
    renderShareModal();
    loadShareDmList();
  }

  function openShareSheet(reel) {
    if (!reel) return;
    openUnifiedShareSheet({ type: 'reel', reel });
  }

  function openShareAnime(anime) {
    if (!anime) return;
    openUnifiedShareSheet({ type: 'anime', anime });
  }

  function closeShareSheet() {
    clearShareCloseTimer();
    if (shareDmSearchTimer) {
      clearTimeout(shareDmSearchTimer);
      shareDmSearchTimer = null;
    }
    shareDraft = null;
    shareDmQuery = '';
    shareDmResults = [];
    shareSentTargets = new Set();
    shareSendingTargets = new Set();
    renderShareModal();
  }

  async function sendToGeneralTarget(jumpToChat = false) {
    if (!shareDraft) return;
    const key = 'general';
    if (shareSendingTargets.has(key) || shareSentTargets.has(key)) return;
    shareSendingTargets.add(key);
    renderShareModal();
    let ok = false;
    if (shareDraft.type === 'reel') {
      ok = await chatCtrl.shareReelToChat(shareDraft.reel);
    } else if (shareDraft.type === 'anime') {
      ok = await chatCtrl.shareAnimeToChat(shareDraft.anime);
    }
    shareSendingTargets.delete(key);
    if (ok) {
      shareSentTargets.add(key);
      bridge.showToast('Sent to General Chat!');
      renderShareModal();
      if (jumpToChat) {
        clearShareCloseTimer();
        shareCloseTimer = setTimeout(() => {
          closeShareSheet();
          if (typeof bridge.onJumpToFeedChat === 'function') bridge.onJumpToFeedChat('general');
          else switchSubTab('chat', { chatView: 'general' });
        }, 220);
      }
    } else {
      renderShareModal();
    }
  }

  async function sendToDmTarget({ targetKey, conversationId = null, targetUserId = null, name = 'chat' }) {
    if (!shareDraft || !targetKey) return;
    if (shareSendingTargets.has(targetKey) || shareSentTargets.has(targetKey)) return;
    shareSendingTargets.add(targetKey);
    renderShareModal();
    const res = await dmCtrl.sendSharedItemToDm({
      conversationId,
      targetUserId,
      item: shareDraft
    });
    shareSendingTargets.delete(targetKey);
    if (res?.ok) {
      shareSentTargets.add(targetKey);
      bridge.showToast(`Sent to ${name}!`);
    } else {
      bridge.showToast(res?.error || 'Could not send message.', true);
    }
    renderShareModal();
  }

  function renderSendPillHtml(targetKey, extraAttrs) {
    const sent = shareSentTargets.has(targetKey);
    const sending = shareSendingTargets.has(targetKey);
    const label = sent
      ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg><span>Sent</span>`
      : sending
        ? `<span>…</span>`
        : `<span>Send</span>`;
    return `<button type="button" class="au-share-send-pill ${sent ? 'is-sent' : ''}" ${extraAttrs} ${sending || sent ? 'disabled' : ''}>${label}</button>`;
  }

  function renderShareModal() {
    const slot = getSharePortalSlot();
    const innerSlot = mountedRoot?.querySelector('#au-feed-share-modal-slot');
    if (innerSlot) innerSlot.innerHTML = '';
    if (!shareDraft) {
      slot.innerHTML = '';
      return;
    }

    const isAnime = shareDraft.type === 'anime';
    const heading = isAnime ? 'Share Anime' : 'Share Reel';
    let previewHtml = '';
    if (isAnime) {
      const a = shareDraft.anime || {};
      const title = a.title || a.titleEnglish || a.titleRomaji || 'Anime';
      const sub = [
        a.format ? String(a.format).replace(/_/g, ' ') : '',
        a.totalEpisodes || a.episodes ? `${a.totalEpisodes || a.episodes} ep` : '',
        a.score ? `★ ${a.score}` : ''
      ].filter(Boolean).join(' · ') || 'Anime';
      const cover = String(a.coverImage || a.cover || '');
      previewHtml = `
        <div class="au-share-preview-card">
          <div class="au-share-preview-poster is-anime">
            ${cover ? `<img class="au-share-preview-thumb" src="${esc(cover)}" alt="" />` : `<span class="au-share-preview-play">★</span>`}
          </div>
          <div class="au-share-preview-meta">
            <span class="au-share-preview-tag">★ Anime</span>
            <div class="au-share-preview-title">${esc(title)}</div>
            <div class="au-share-preview-sub">${esc(sub)}</div>
          </div>
        </div>
      `;
    } else {
      const r = shareDraft.reel || {};
      const thumb = sanitizeReelThumbUrl(r.thumbnail_url, r.youtube_id);
      previewHtml = `
        <div class="au-share-preview-card">
          <div class="au-share-preview-poster">
            <img class="au-share-preview-thumb" src="${esc(thumb)}" alt="" />
            <span class="au-share-preview-play" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>
            </span>
          </div>
          <div class="au-share-preview-meta">
            <span class="au-share-preview-tag">
              <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" aria-hidden="true"><polygon points="8 5 19 12 8 19 8 5"/></svg>
              Reel
            </span>
            <div class="au-share-preview-title">${esc(r.title || 'Anime Reel')}</div>
            <div class="au-share-preview-sub">${esc(r.channel_title || 'Creator')}</div>
          </div>
        </div>
      `;
    }

    const q = shareDmQuery.trim();
    const convIdsShown = new Set();
    const dmRows = q
      ? shareDmResults.map((u) => {
          const name = u.display_name || u.username || 'Member';
          const key = `user:${u.id}`;
          return {
            key,
            name,
            sub: u.username ? `@${u.username}` : 'Send DM',
            avatarKey: u.avatar_key || 'avatar_1',
            avatarUrl: u.avatar_url || '',
            attrs: `data-share-dm-user="${esc(u.id)}" data-share-dm-name="${esc(name)}"`
          };
        })
      : shareDmList.map((c) => {
          const p = c.peer || {};
          const name = p.display_name || p.username || 'Member';
          const key = `conv:${c.id}`;
          convIdsShown.add(p.id);
          return {
            key,
            name,
            sub: p.username ? `@${p.username}` : 'Direct message',
            avatarKey: p.avatar_key || 'avatar_1',
            avatarUrl: p.avatar_url || '',
            attrs: `data-share-dm-conv="${esc(c.id)}" data-share-dm-name="${esc(name)}"`
          };
        });

    const anySent = shareSentTargets.size > 0;
    const prevFocus = slot.querySelector('#au-share-dm-search');
    const restoreCaret = prevFocus === document.activeElement ? prevFocus.selectionStart : null;

    slot.innerHTML = `
      <div class="au-feed-modal-backdrop au-share-portal-backdrop" data-share-close="1">
        <div class="au-feed-modal-card au-share-sheet-card" role="dialog" aria-modal="true" aria-label="${heading}" onclick="event.stopPropagation()">
          <div class="au-share-sheet-handle" aria-hidden="true"></div>
          <div class="au-share-sheet-head">
            <h4>${heading}</h4>
            <button type="button" class="au-share-close-btn" data-share-close="1" aria-label="Close">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>

          ${previewHtml}

          <div class="au-share-dest-list">
            <div class="au-share-dest-row is-general">
              <div class="au-share-dest-info">
                <div class="au-share-dest-avatar" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                </div>
                <div class="au-share-dest-text">
                  <span class="au-share-dest-name">General Chat</span>
                  <span class="au-share-dest-sub">Everyone in Feed Chat</span>
                </div>
              </div>
              ${renderSendPillHtml('general', 'data-share-send="stay"')}
            </div>

            <div class="au-share-dm-head">
              <span>Direct Messages</span>
              <input type="search" class="au-share-dm-search" id="au-share-dm-search" placeholder="Search people…" value="${esc(shareDmQuery)}" autocomplete="off" />
            </div>

            <div class="au-share-dm-scroll">
              ${
                shareDmLoading && !dmRows.length
                  ? `<div class="au-share-dm-empty">Loading chats…</div>`
                  : dmRows.length === 0
                    ? `<div class="au-share-dm-empty">${q ? 'No matching users found.' : 'No recent DMs yet — search a username above.'}</div>`
                    : dmRows.map((row) => `
                        <div class="au-share-dest-row">
                          <div class="au-share-dest-info">
                            <div class="au-share-dm-av">${bridge.renderAvatarCircle(row.avatarKey, row.name, 36, row.avatarUrl)}</div>
                            <div class="au-share-dest-text">
                              <span class="au-share-dest-name">${esc(row.name)}</span>
                              <span class="au-share-dest-sub">${esc(row.sub)}</span>
                            </div>
                          </div>
                          ${renderSendPillHtml(row.key, row.attrs)}
                        </div>
                      `).join('')
              }
            </div>
          </div>

          <div class="au-share-sheet-footer">
            <span class="au-share-sheet-note">${anySent ? `Sent to ${shareSentTargets.size} chat${shareSentTargets.size > 1 ? 's' : ''}` : 'Choose General Chat or a DM'}</span>
            <button type="button" class="au-share-open-chat-link" data-share-open-chat="1">${anySent ? 'Done' : 'Open Chat →'}</button>
          </div>
        </div>
      </div>
    `;

    const searchInp = slot.querySelector('#au-share-dm-search');
    if (searchInp) {
      if (restoreCaret !== null) {
        searchInp.focus();
        try { searchInp.setSelectionRange(restoreCaret, restoreCaret); } catch (_) {}
      }
      searchInp.addEventListener('input', () => {
        shareDmQuery = searchInp.value;
        if (shareDmSearchTimer) clearTimeout(shareDmSearchTimer);
        if (!shareDmQuery.trim()) {
          shareDmResults = [];
          renderShareModal();
          return;
        }
        shareDmSearchTimer = setTimeout(async () => {
          shareDmLoading = true;
          renderShareModal();
          shareDmResults = await dmCtrl.searchShareUsers(shareDmQuery);
          shareDmLoading = false;
          renderShareModal();
        }, 260);
      });
    }

    slot.querySelectorAll('[data-share-close]').forEach((el) => {
      el.onclick = () => closeShareSheet();
    });
    slot.querySelectorAll('[data-share-send]').forEach((btn) => {
      btn.onclick = () => sendToGeneralTarget(btn.getAttribute('data-share-send') === 'jump');
    });
    slot.querySelectorAll('[data-share-dm-conv]').forEach((btn) => {
      btn.onclick = () => sendToDmTarget({
        targetKey: `conv:${btn.getAttribute('data-share-dm-conv')}`,
        conversationId: btn.getAttribute('data-share-dm-conv'),
        name: btn.getAttribute('data-share-dm-name') || 'DM'
      });
    });
    slot.querySelectorAll('[data-share-dm-user]').forEach((btn) => {
      btn.onclick = () => sendToDmTarget({
        targetKey: `user:${btn.getAttribute('data-share-dm-user')}`,
        targetUserId: btn.getAttribute('data-share-dm-user'),
        name: btn.getAttribute('data-share-dm-name') || 'DM'
      });
    });
    slot.querySelectorAll('[data-share-open-chat]').forEach((btn) => {
      btn.onclick = () => {
        const hadSent = shareSentTargets.size > 0;
        const sentGeneral = shareSentTargets.has('general');
        closeShareSheet();
        if (!hadSent) {
          if (typeof bridge.onJumpToFeedChat === 'function') bridge.onJumpToFeedChat(sentGeneral ? 'general' : 'inbox');
          else switchSubTab('chat', { chatView: sentGeneral ? 'general' : 'inbox' });
        }
      };
    });
  }

  return {
    renderContainerHtml() {
      const badgeStyle = unreadCount > 0 ? 'inline-flex' : 'none';
      const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
      const hasTagDot = Boolean(typeof bridge.hasFeedTagUnread === 'function' && bridge.hasFeedTagUnread());
      const modeClass = activeSubTab === 'chat'
        ? (chatViewMode === 'inbox' ? 'is-chat-mode is-dm-inbox-mode' : 'is-chat-mode')
        : 'is-reels-mode';
      return `
        <section class="au-feed-root ${modeClass}" id="au-unified-feed-root" aria-label="Anime Universe Feed">
          <header class="au-feed-topbar">
            <div class="au-feed-brand-block">
              <span class="au-feed-eyebrow micro-label">ANIME UNIVERSE</span>
              <h2 class="au-feed-heading serif-heading">Feed</h2>
            </div>
            <div class="au-feed-segmented" role="tablist" aria-label="Feed sections">
              <button type="button" class="au-feed-seg-btn ${activeSubTab === 'reels' ? 'active' : ''}" role="tab" aria-selected="${activeSubTab === 'reels'}" data-feed-subtab="reels">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="4"/><polygon points="10 8 16 12 10 16 10 8" fill="currentColor" stroke="none"/></svg>
                <span>Reels</span>
              </button>
              <button type="button" class="au-feed-seg-btn ${activeSubTab === 'chat' ? 'active' : ''}" role="tab" aria-selected="${activeSubTab === 'chat'}" data-feed-subtab="chat">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                <span>Chat</span>
                <span class="au-feed-unread-pill" data-feed-chat-badge style="display:${badgeStyle};">${badgeText}</span>
                ${hasTagDot ? '<span class="feed-chat-tag-red-dot" data-feed-tag-dot="1" aria-label="You were tagged in Feed Chat"></span>' : ''}
              </button>
            </div>
          </header>

          <div class="au-feed-panes">
            <div id="au-feed-pane-reels" class="au-feed-pane ${activeSubTab === 'reels' ? 'is-active' : ''}"></div>
            <div id="au-feed-pane-chat" class="au-feed-pane ${activeSubTab === 'chat' ? 'is-active' : ''}"></div>
          </div>

          <div id="au-feed-share-modal-slot"></div>
        </section>
      `;
    },

    mount(rootEl) {
      mountedRoot = rootEl;
      if (!mountedRoot) return;
      mountedRoot.querySelectorAll('[data-feed-subtab]').forEach((btn) => {
        btn.onclick = () => {
          const next = btn.getAttribute('data-feed-subtab');
          if (next) {
            switchSubTab(next, next === 'reels' && activeSubTab === 'reels' ? { forceRefresh: true } : {});
          }
        };
      });
      const shouldForceRefresh = pendingRefreshOnMount;
      pendingRefreshOnMount = false;
      switchSubTab(activeSubTab, shouldForceRefresh && activeSubTab === 'reels' ? { forceRefresh: true } : {});
      renderShareModal();
    },

    unmount() {
      clearShareCloseTimer();
      reelsCtrl.unmount();
      chatCtrl.unmount();
      dmCtrl.unmount();
      mountedRoot = null;
    },

    prepareRefreshOnMount() {
      pendingRefreshOnMount = false;
      chatViewMode = 'inbox';
      saveSubTab('chat');
    },

    refreshReels({ switchToReels = true } = {}) {
      if (!mountedRoot) {
        if (switchToReels) {
          pendingRefreshOnMount = true;
          saveSubTab('reels');
        }
        return;
      }
      if (switchToReels) {
        switchSubTab('reels', { forceRefresh: true });
      } else if (activeSubTab === 'reels') {
        reelsCtrl.refreshReels();
      }
    },

    controlReels(command = 'open') {
      const cmd = String(command || 'open').trim().toLowerCase();
      saveSubTab('reels');
      if (mountedRoot && activeSubTab !== 'reels') {
        switchSubTab('reels', {});
      }
      const runCmd = () => {
        if (cmd === 'play') reelsCtrl.play();
        else if (cmd === 'pause') reelsCtrl.pause();
        else if (cmd === 'toggle_play_pause') reelsCtrl.togglePlayPause();
        else if (cmd === 'next') reelsCtrl.nextReel();
        else if (cmd === 'previous') reelsCtrl.prevReel();
        else if (cmd === 'mute') reelsCtrl.setMuted(true);
        else if (cmd === 'unmute') reelsCtrl.setMuted(false);
        else if (cmd === 'toggle_mute') reelsCtrl.toggleMute();
        else if (cmd === 'open') reelsCtrl.play();
      };
      if (mountedRoot) {
        setTimeout(runCmd, 120);
      } else {
        setTimeout(runCmd, 380);
      }
    },

    syncAuthSession() {
      chatCtrl.initBackgroundUnread(updateGeneralUnread);
      dmCtrl.initBackgroundUnread(updateDmUnread);
    },

    disconnectOnSignOut() {
      pendingRefreshOnMount = false;
      reelsCtrl.unmount();
      chatCtrl.disconnect();
      dmCtrl.disconnect();
      generalUnreadCount = 0;
      dmUnreadCount = 0;
      unreadCount = 0;
      updateUnreadIndicators(0);
    },

    openChat({ targetMessageId = null, focusComposer = false } = {}) {
      pendingRefreshOnMount = false;
      saveSubTab('chat');
      chatViewMode = targetMessageId || focusComposer ? 'general' : chatViewMode;
      if (mountedRoot) {
        switchSubTab('chat', {
          chatView: targetMessageId || focusComposer ? 'general' : 'inbox',
          targetMessageId,
          focusComposer
        });
      } else if (targetMessageId) {
        chatCtrl.openMessageById(targetMessageId);
      }
    },

    openMessages({ conversationId = null } = {}) {
      pendingRefreshOnMount = false;
      saveSubTab('chat');
      chatViewMode = 'inbox';
      if (mountedRoot) {
        switchSubTab('chat', { chatView: 'inbox', targetConversationId: conversationId });
      } else if (conversationId) {
        dmCtrl.openConversationById(conversationId);
      }
    },

    syncOwnCustomization(patch) {
      chatCtrl.syncOwnCustomization(patch);
      if (typeof dmCtrl.syncOwnCustomization === 'function') {
        dmCtrl.syncOwnCustomization(patch);
      }
    },

    openShareSheet(reel) {
      openShareSheet(reel);
    },

    openShareAnime(anime) {
      openShareAnime(anime);
    },

    getUnreadCount() {
      return unreadCount;
    },

    getActiveSubTab() {
      return activeSubTab;
    },

    getActiveChatContext() {
      return {
        subtab: activeSubTab,
        chatView: chatViewMode,
        conversationId:
          activeSubTab === 'chat' && chatViewMode === 'inbox' && typeof dmCtrl.getActiveConversationId === 'function'
            ? dmCtrl.getActiveConversationId()
            : null
      };
    }
  };
}
