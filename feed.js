// ============================================================================
// ANIME UNIVERSE — Unified Feed Coordinator (Reels + Global Feed Chat)
// Connects Reels and Feed Chat seamlessly with preserved sub-section state,
// instant switching without reloads, and integrated Reel-to-Chat sharing.
// ============================================================================

import { createFeedReelsController, sanitizeReelThumbUrl } from './feed-reels.js?v=2.51.0';
import { createFeedChatController } from './feed-chat.js?v=2.51.0';

const SUBTAB_STORAGE_KEY = 'au_feed_active_subtab';

export function createUnifiedFeed(bridge) {
  let activeSubTab = (() => {
    try {
      const saved = sessionStorage.getItem(SUBTAB_STORAGE_KEY);
      return saved === 'chat' ? 'chat' : 'reels';
    } catch (_) {
      return 'reels';
    }
  })();

  let mountedRoot = null;
  let shareDraftReel = null;
  let shareCaption = '';
  let shareSending = false;
  let unreadCount = 0;

  const reelsCtrl = createFeedReelsController(bridge);
  const chatCtrl = createFeedChatController(bridge);

  function esc(v) {
    return bridge.escapeHtml(String(v ?? ''));
  }

  function saveSubTab(tab) {
    activeSubTab = tab === 'chat' ? 'chat' : 'reels';
    try { sessionStorage.setItem(SUBTAB_STORAGE_KEY, activeSubTab); } catch (_) {}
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
    if (!mountedRoot) return;

    mountedRoot.classList.toggle('is-reels-mode', activeSubTab === 'reels');
    mountedRoot.classList.toggle('is-chat-mode', activeSubTab === 'chat');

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
      if (!opts.keepReturnContext) {
        reelsCtrl.setOpenedFromChat(false);
      }
      if (reelsPane) {
        reelsCtrl.mount(reelsPane, {
          onShare: (reel) => openShareSheet(reel),
          onReturnToChat: () => switchSubTab('chat', { preserveScroll: true }),
          onOpenFeedChat: () => switchSubTab('chat', { focusComposer: true }),
          onSwitchSubTab: (tab) => switchSubTab(tab, tab === 'chat' ? { preserveScroll: true } : {}),
          getUnreadCount: () => unreadCount
        });
      }
      updateUnreadIndicators(unreadCount);
    } else {
      reelsCtrl.pause();
      if (chatPane) {
        chatCtrl.mount(chatPane, {
          targetMessageId: opts.targetMessageId || null,
          preserveScroll: Boolean(opts.preserveScroll),
          onOpenReel: (reelMeta) => {
            saveSubTab('reels');
            reelsCtrl.openSpecificReel(reelMeta, true);
            switchSubTab('reels', { keepReturnContext: true });
          },
          onUnreadChange: updateUnreadIndicators
        });
      }
    }
    if (opts.focusComposer && activeSubTab === 'chat') {
      setTimeout(() => mountedRoot?.querySelector('#au-feed-chat-input')?.focus(), 60);
    }
  }

  function openShareSheet(reel) {
    if (!bridge.getSession()?.userId) {
      bridge.showToast('Sign in to share reels into Feed Chat.', true);
      return;
    }
    shareDraftReel = reel;
    shareCaption = '';
    shareSending = false;
    renderShareModal();
  }

  function closeShareSheet() {
    shareDraftReel = null;
    shareCaption = '';
    shareSending = false;
    renderShareModal();
  }

  async function confirmShareReel(jumpToChat = false) {
    if (!shareDraftReel || shareSending) return;
    shareSending = true;
    renderShareModal();
    const ok = await chatCtrl.shareReelToChat(shareDraftReel, shareCaption);
    shareSending = false;
    if (ok) {
      const sharedTitle = shareDraftReel.title || 'Reel';
      shareDraftReel = null;
      shareCaption = '';
      renderShareModal();
      bridge.showToast(`Shared "${sharedTitle.slice(0, 42)}" to Feed Chat!`);
      if (jumpToChat) {
        switchSubTab('chat');
      }
    } else {
      renderShareModal();
    }
  }

  function renderShareModal() {
    const slot = mountedRoot?.querySelector('#au-feed-share-modal-slot');
    if (!slot) return;
    if (!shareDraftReel) {
      slot.innerHTML = '';
      return;
    }
    const thumb = sanitizeReelThumbUrl(shareDraftReel.thumbnail_url, shareDraftReel.youtube_id);
    slot.innerHTML = `
      <div class="au-feed-modal-backdrop" data-share-close="1">
        <div class="au-feed-modal-card au-share-sheet-card" onclick="event.stopPropagation()">
          <div class="au-share-sheet-head">
            <h4>Share to Chat</h4>
            <button type="button" class="au-share-close-btn" data-share-close="1" aria-label="Close">✕</button>
          </div>
          <div class="au-share-preview-box">
            <img class="au-share-preview-thumb" src="${esc(thumb)}" alt="" />
            <div class="au-share-preview-meta">
              <span class="au-chat-reel-pill">Anime Universe Reel</span>
              <div class="au-share-preview-title">${esc(shareDraftReel.title || 'Anime Reel')}</div>
              <div class="au-share-preview-sub">${esc(shareDraftReel.channel_title || 'Creator')}</div>
            </div>
          </div>
          <textarea id="au-share-caption-input" class="au-feed-modal-textarea" rows="2" maxlength="500" placeholder="Add an optional note for the community...">${esc(shareCaption)}</textarea>
          <div class="au-feed-modal-actions">
            <button type="button" class="au-feed-btn-secondary" data-share-send="stay" ${shareSending ? 'disabled' : ''}>
              ${shareSending ? 'Sharing...' : 'Send & Keep Watching'}
            </button>
            <button type="button" class="au-feed-btn-primary" data-share-send="jump" ${shareSending ? 'disabled' : ''}>
              ${shareSending ? 'Sharing...' : 'Send & Open Chat'}
            </button>
          </div>
        </div>
      </div>
    `;

    slot.querySelectorAll('[data-share-close]').forEach((el) => {
      el.onclick = () => closeShareSheet();
    });
    const capEl = slot.querySelector('#au-share-caption-input');
    if (capEl) {
      capEl.oninput = () => { shareCaption = capEl.value; };
      capEl.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          confirmShareReel(true);
        }
      };
    }
    slot.querySelectorAll('[data-share-send]').forEach((btn) => {
      btn.onclick = () => {
        const mode = btn.getAttribute('data-share-send');
        confirmShareReel(mode === 'jump');
      };
    });
  }

  return {
    renderContainerHtml() {
      const badgeStyle = unreadCount > 0 ? 'inline-flex' : 'none';
      const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
      const modeClass = activeSubTab === 'chat' ? 'is-chat-mode' : 'is-reels-mode';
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
          if (next) switchSubTab(next);
        };
      });
      switchSubTab(activeSubTab);
      renderShareModal();
    },

    unmount() {
      reelsCtrl.unmount();
      chatCtrl.unmount();
      mountedRoot = null;
    },

    syncAuthSession() {
      chatCtrl.initBackgroundUnread(updateUnreadIndicators);
    },

    disconnectOnSignOut() {
      reelsCtrl.unmount();
      chatCtrl.disconnect();
      unreadCount = 0;
      updateUnreadIndicators(0);
    },

    openChat({ targetMessageId = null, focusComposer = false } = {}) {
      saveSubTab('chat');
      if (mountedRoot) {
        switchSubTab('chat', { targetMessageId, focusComposer });
      } else if (targetMessageId) {
        chatCtrl.openMessageById(targetMessageId);
      }
    },

    syncOwnCustomization(patch) {
      chatCtrl.syncOwnCustomization(patch);
    },

    getUnreadCount() {
      return unreadCount;
    },

    getActiveSubTab() {
      return activeSubTab;
    }
  };
}
