// ============================================================================
// ANIME UNIVERSE — HashRouter Navigation & Tauri 2 Android Back Gesture Hook
// Implements:
// 1. Real HashRouter routes (#/home, #/discover, #/feed, #/library, #/community,
//    #/profile, #/settings, #/notifications, #/downloads, #/anime/:id) synced
//    with browser history (pushState / popstate / hashchange / navigate(-1)).
// 2. Custom hook `useAndroidBack()` using `onBackButtonPress` and `exit(0)`
//    from '@tauri-apps/api/app' (v2.9+).
//    - Closes open modals, sheets, drawers, context menus, or viewers first
//    - Navigates back (`navigate(-1)`) when not on the home route
//    - Requires a second back press within 2 seconds on the home route to exit,
//      displaying "Press back again to exit" before calling `exit(0)`.
//    - Safely checks `window.__TAURI_INTERNALS__` inside try/catch and
//      unregisters via `PluginListener.unregister()` on cleanup.
// ============================================================================

import { onBackButtonPress, exit } from './tauri-api-app.js?v=2.98.0';

const HOME_HASHES = new Set(['', '#', '#/', '#/home']);
const EXIT_CONFIRM_WINDOW_MS = 2000;

let activeRouterBridge = null;
let isApplyingPopState = false;
let historyDepth = 0;
let lastKnownHash = '';
let routerListenersAttached = false;

/**
 * Normalizes any hash string into a canonical route path (e.g. '/home', '/anime/21').
 */
export function normalizeHashPath(rawHash = typeof window !== 'undefined' ? window.location.hash : '') {
  const trimmed = String(rawHash || '').trim();
  if (!trimmed || trimmed === '#' || trimmed === '#/') {
    return '/home';
  }
  const withoutHash = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  const withLeadingSlash = withoutHash.startsWith('/') ? withoutHash : `/${withoutHash}`;
  const cleaned = withLeadingSlash.replace(/\/+$/, '');
  return cleaned || '/home';
}

export function isHomeRoute(rawHash = typeof window !== 'undefined' ? window.location.hash : '') {
  const path = normalizeHashPath(rawHash);
  return path === '/' || path === '/home' || HOME_HASHES.has(String(rawHash || '').trim());
}

/**
 * Computes the canonical hash route (#/...) for the current Anime Universe screen state.
 */
export function computeHashForState(state, getFeedSubTab = null) {
  if (!state || typeof state !== 'object') return '#/home';
  const tab = String(state.tab || 'home');

  if (tab === 'detail') {
    const animeId = Number(state.detailAnime?.animeId || 0);
    return animeId > 0 ? `#/anime/${animeId}` : '#/detail';
  }
  if (tab === 'mylist') {
    return '#/library';
  }
  if (tab === 'discover') {
    return '#/discover';
  }
  if (tab === 'feed') {
    const sub = typeof getFeedSubTab === 'function' ? getFeedSubTab() : 'reels';
    return sub === 'chat' ? '#/feed/chat' : '#/feed';
  }
  if (tab === 'community') {
    const viewTab = String(state.communityViewTab || 'feed');
    return viewTab && viewTab !== 'feed' ? `#/community/${viewTab}` : '#/community';
  }
  if (tab === 'profile') {
    return '#/profile';
  }
  if (tab === 'taste') {
    return '#/taste';
  }
  if (tab === 'settings') {
    const cat = String(state.settingsCategory || '').trim().toLowerCase();
    return cat ? `#/settings/${cat}` : '#/settings';
  }
  if (tab === 'notifications') {
    return '#/notifications';
  }
  if (tab === 'downloads') {
    return '#/downloads';
  }
  return '#/home';
}

/**
 * Applies a hash route (#/...) to the Anime Universe app state when browser history changes.
 */
export function applyHashRouteToApp(rawHash, bridge = activeRouterBridge) {
  if (!bridge || !bridge.state) return false;
  const state = bridge.state;
  const path = normalizeHashPath(rawHash);
  const parts = path.split('/').filter(Boolean);
  const head = (parts[0] || 'home').toLowerCase();
  const sub = parts[1] || '';

  isApplyingPopState = true;
  try {
    if (head === 'anime' || head === 'detail') {
      const targetId = Number(sub || state.detailAnime?.animeId || 0);
      if (targetId > 0) {
        if (
          state.tab !== 'detail' ||
          Number(state.detailAnime?.animeId || 0) !== targetId
        ) {
          if (typeof bridge.openAnimeDetail === 'function') {
            bridge.openAnimeDetail(targetId);
            return true;
          }
        }
        state.tab = 'detail';
      } else {
        state.tab = 'home';
      }
    } else if (head === 'library' || head === 'mylist') {
      state.settingsCategory = null;
      state.tab = 'mylist';
    } else if (head === 'discover' || head === 'explore') {
      state.settingsCategory = null;
      state.tab = 'discover';
    } else if (head === 'feed') {
      state.settingsCategory = null;
      state.tab = 'feed';
      if (typeof bridge.setFeedSubTab === 'function') {
        bridge.setFeedSubTab(sub.toLowerCase() === 'chat' ? 'chat' : 'reels');
      }
    } else if (head === 'community') {
      state.settingsCategory = null;
      state.tab = 'community';
      const allowedSub = ['feed', 'random', 'top', 'tagged'];
      if (sub && allowedSub.includes(sub.toLowerCase())) {
        state.communityViewTab = sub.toLowerCase();
      } else if (!sub) {
        state.communityViewTab = 'feed';
      }
      if (typeof bridge.onEnterCommunityTab === 'function') {
        bridge.onEnterCommunityTab(state.communityViewTab);
      }
    } else if (head === 'profile') {
      state.settingsCategory = null;
      state.tab = 'profile';
    } else if (head === 'taste') {
      state.settingsCategory = null;
      state.tab = 'taste';
    } else if (head === 'settings') {
      state.tab = 'settings';
      state.settingsCategory = sub ? sub.toUpperCase() : null;
    } else if (head === 'notifications') {
      state.settingsCategory = null;
      state.tab = 'notifications';
    } else if (head === 'downloads') {
      state.settingsCategory = null;
      state.tab = bridge.isTauri ? 'home' : 'downloads';
    } else {
      state.settingsCategory = null;
      state.tab = 'home';
    }

    if (state.tab !== 'detail' && !state.communityCommentsAnimeId) {
      if (typeof bridge.disconnectDiscussion === 'function') {
        bridge.disconnectDiscussion();
      }
    }

    if (typeof bridge.renderApp === 'function') {
      bridge.renderApp();
    }
    return true;
  } finally {
    isApplyingPopState = false;
  }
}

/**
 * Synchronizes the URL hash and browser history whenever the app renders a screen change.
 */
export function syncRouteFromAppRender(bridge = activeRouterBridge) {
  if (typeof window === 'undefined' || !bridge || !bridge.state) return;
  activeRouterBridge = bridge;

  const targetHash = computeHashForState(bridge.state, bridge.getFeedSubTab);
  const currentHash = window.location.hash || '';

  if (!currentHash || currentHash === '#' || currentHash === '#/') {
    lastKnownHash = targetHash;
    try {
      window.history.replaceState({ auHash: targetHash, depth: historyDepth }, '', targetHash);
    } catch (_) {}
    return;
  }

  if (isApplyingPopState) {
    lastKnownHash = currentHash;
    return;
  }

  if (currentHash !== targetHash) {
    historyDepth += 1;
    lastKnownHash = targetHash;
    try {
      window.history.pushState({ auHash: targetHash, depth: historyDepth }, '', targetHash);
    } catch (_) {
      window.location.hash = targetHash;
    }
  } else {
    lastKnownHash = targetHash;
  }
}

/**
 * Programmatic navigation helper equivalent to React Router's `navigate(to)`.
 * Supports `navigate(-1)` to go back in history or `navigate('/route')` to push a route.
 */
export function navigate(to, options = {}) {
  if (typeof window === 'undefined') return;

  if (typeof to === 'number') {
    if (to < 0) {
      const beforeHash = window.location.hash;
      const beforeTab = activeRouterBridge?.state?.tab;

      if (historyDepth > 0 && window.history.length > 1) {
        historyDepth = Math.max(0, historyDepth + to);
        window.history.go(to);

        // Safety fallback if the WebView history stack was at its root entry
        setTimeout(() => {
          if (
            window.location.hash === beforeHash &&
            activeRouterBridge?.state?.tab === beforeTab &&
            !isHomeRoute(window.location.hash)
          ) {
            applyHashRouteToApp('#/home', activeRouterBridge);
            try {
              window.history.replaceState({ auHash: '#/home', depth: 0 }, '', '#/home');
            } catch (_) {}
          }
        }, 65);
      } else {
        // No previous history entry in stack: step out of sub-screen or return to #/home
        if (activeRouterBridge?.state) {
          const st = activeRouterBridge.state;
          if (st.tab === 'settings' && st.settingsCategory) {
            applyHashRouteToApp('#/settings', activeRouterBridge);
            try {
              window.history.replaceState({ auHash: '#/settings', depth: 0 }, '', '#/settings');
            } catch (_) {}
            return;
          }
          if (st.tab === 'settings' || st.tab === 'taste') {
            applyHashRouteToApp('#/profile', activeRouterBridge);
            try {
              window.history.replaceState({ auHash: '#/profile', depth: 0 }, '', '#/profile');
            } catch (_) {}
            return;
          }
          if (st.tab === 'detail' && st.previousTab && st.previousTab !== 'detail') {
            const prevHash = computeHashForState({ ...st, tab: st.previousTab }, activeRouterBridge.getFeedSubTab);
            applyHashRouteToApp(prevHash, activeRouterBridge);
            try {
              window.history.replaceState({ auHash: prevHash, depth: 0 }, '', prevHash);
            } catch (_) {}
            return;
          }
        }
        applyHashRouteToApp('#/home', activeRouterBridge);
        try {
          window.history.replaceState({ auHash: '#/home', depth: 0 }, '', '#/home');
        } catch (_) {}
      }
    }
    return;
  }

  const targetHash = String(to || '#/home').startsWith('#')
    ? String(to)
    : `#${String(to).startsWith('/') ? to : `/${to}`}`;

  if (options.replace) {
    lastKnownHash = targetHash;
    try {
      window.history.replaceState({ auHash: targetHash, depth: historyDepth }, '', targetHash);
    } catch (_) {
      window.location.hash = targetHash;
    }
    applyHashRouteToApp(targetHash, activeRouterBridge);
  } else {
    historyDepth += 1;
    lastKnownHash = targetHash;
    try {
      window.history.pushState({ auHash: targetHash, depth: historyDepth }, '', targetHash);
    } catch (_) {
      window.location.hash = targetHash;
    }
    applyHashRouteToApp(targetHash, activeRouterBridge);
  }
}

/**
 * Checks whether any modal, sheet, drawer, context menu, or media/image overlay is currently open,
 * and closes the topmost one. Returns `true` if an overlay was closed, or `false` if none was open.
 */
export function closeTopmostModalOrOverlay(bridge = activeRouterBridge) {
  const doc = typeof document !== 'undefined' ? document : null;
  const state = bridge?.state || null;

  // -1. Yuki AI Assistant modal (always close first on Back gesture/button)
  if (typeof bridge?.isYukiOpen === 'function' && bridge.isYukiOpen()) {
    if (typeof bridge.closeYuki === 'function') {
      bridge.closeYuki();
      return true;
    }
  }
  if (doc?.getElementById('yuki-assistant-root')) {
    const yukiCloseBtn = doc.getElementById('yuki-close-btn');
    if (yukiCloseBtn) {
      yukiCloseBtn.click();
    } else {
      doc.getElementById('yuki-assistant-root')?.remove();
    }
    return true;
  }

  // 0. Community Anime Scout Bot modal (always close first on Back gesture/button)
  if (typeof bridge?.isCommunityBotOpen === 'function' && bridge.isCommunityBotOpen()) {
    if (typeof bridge.closeCommunityBot === 'function') {
      bridge.closeCommunityBot();
      return true;
    }
  }
  if (doc?.getElementById('comm-bot-modal-root')) {
    const botCloseBtn = doc.getElementById('comm-bot-close-btn');
    if (botCloseBtn) {
      botCloseBtn.click();
    } else {
      doc.getElementById('comm-bot-modal-root')?.remove();
    }
    return true;
  }

  // 1. First-time notification permission modal
  if (state?.showFirstTimeNotifPopup || doc?.getElementById('first-time-notif-backdrop')) {
    if (state) {
      state.showFirstTimeNotifPopup = false;
      state.firstTimeNotifDeniedGuide = false;
    }
    if (typeof bridge?.syncFirstTimeNotifPopupOverlayDOM === 'function') {
      bridge.syncFirstTimeNotifPopupOverlayDOM();
    } else {
      doc?.getElementById('first-time-notif-backdrop')?.remove();
    }
    return true;
  }

  // 2. In-app notification banner overlay
  if (state?.inAppNotifBanner || doc?.getElementById('in-app-notif-banner')) {
    if (state) state.inAppNotifBanner = null;
    doc?.getElementById('in-app-notif-banner')?.remove();
    if (typeof bridge?.renderApp === 'function') bridge.renderApp();
    return true;
  }

  // 3. Context menus, inline episode editors, and quick-rate popovers in state
  if (state) {
    if (state.discussion?.contextMenu) {
      state.discussion.contextMenu = null;
      bridge?.renderApp?.();
      return true;
    }
    if (state.contextMenu) {
      state.contextMenu = null;
      bridge?.renderApp?.();
      return true;
    }
    if (state.collectionContextMenu) {
      state.collectionContextMenu = null;
      bridge?.renderApp?.();
      return true;
    }
    if (state.inlineEpEdit) {
      state.inlineEpEdit = null;
      bridge?.renderApp?.();
      return true;
    }
    if (state.communityQuickRate) {
      state.communityQuickRate = null;
      bridge?.renderApp?.();
      return true;
    }
    if (state.discussion?.emojiTrayOpen) {
      state.discussion.emojiTrayOpen = false;
      bridge?.renderApp?.();
      return true;
    }
  }

  // 4. Feed / Feed Chat / Feed Reels sheets, modals, drawers, and context menus in DOM
  if (doc) {
    const shareCloseBtn = doc.querySelector('#au-feed-share-modal-slot [data-share-close]');
    if (shareCloseBtn) {
      shareCloseBtn.click();
      return true;
    }

    const reportCloseBtn = doc.querySelector('.au-feed-modal-backdrop[data-chat-action="close-report"]');
    if (reportCloseBtn) {
      reportCloseBtn.click();
      return true;
    }

    const blockedCloseBtn = doc.querySelector('.au-feed-modal-backdrop[data-chat-action="close-blocked"]');
    if (blockedCloseBtn) {
      blockedCloseBtn.click();
      return true;
    }

    const feedCtxMenu = doc.querySelector('.au-chat-ctx-menu');
    if (feedCtxMenu) {
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return true;
    }

    const mentionDropdown = doc.querySelector('#au-feed-mention-dropdown:not([hidden])');
    if (mentionDropdown && mentionDropdown.children.length > 0) {
      const chatInput = doc.getElementById('au-feed-chat-input');
      if (chatInput) {
        chatInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return true;
      }
    }

    const feedEmojiDrawer = doc.querySelector('.au-chat-emoji-drawer:not([hidden])');
    if (feedEmojiDrawer) {
      const toggleEmojiBtn = doc.querySelector('[data-chat-action="toggle-emoji"]');
      if (toggleEmojiBtn) {
        toggleEmojiBtn.click();
        return true;
      }
    }

    const returnToChatBtn = doc.querySelector('[data-reel-action="return-chat"]');
    if (returnToChatBtn && returnToChatBtn.offsetParent !== null) {
      returnToChatBtn.click();
      return true;
    }
  }

  // 5. Nested Profile customization modals (close inner modal back to Custom Profile sheet first)
  if (state) {
    if (state.showAvatarFramesModal) {
      state.showAvatarFramesModal = false;
      bridge?.renderApp?.();
      return true;
    }
    if (state.showCommentDecorationsModal) {
      state.showCommentDecorationsModal = false;
      bridge?.renderApp?.();
      return true;
    }

    // 6. Primary App modals & sheets
    if (
      state.confirmRemoveHomeAnime ||
      state.quickEditAnime ||
      state.showCreateCollectionModal ||
      state.showAvatarModal ||
      state.showCustomProfileModal ||
      state.showProfileEditModal ||
      state.communityCommentsAnimeId !== null
    ) {
      state.confirmRemoveHomeAnime = null;
      state.quickEditAnime = null;
      state.showCreateCollectionModal = false;
      state.showAvatarModal = false;
      state.showCustomProfileModal = false;
      state.showProfileEditModal = false;
      state.communityCommentsAnimeId = null;
      state.communityCommentsAnimeFallback = null;
      state.pendingCommunityReplyUser = null;
      state.editingCommunityReviewAnimeId = null;
      state.editingCommunityReviewSaving = false;
      if (state.discussion) {
        state.discussion.contextMenu = null;
        state.discussion.emojiTrayOpen = false;
      }
      if (state.tab !== 'detail' && typeof bridge?.disconnectDiscussion === 'function') {
        bridge.disconnectDiscussion();
      }
      bridge?.renderApp?.();
      return true;
    }

    // 7. Open filter drawers / popovers
    if (state.tab === 'discover' && state.discoverFilterTabOpen) {
      state.discoverFilterTabOpen = false;
      bridge?.renderApp?.();
      return true;
    }
    if (state.tab === 'community' && state.communityUserFilterOpen) {
      state.communityUserFilterOpen = false;
      bridge?.renderApp?.();
      return true;
    }
  }

  // 8. Generic DOM modal / sheet / drawer / image viewer fallback
  if (doc) {
    const closeBtn = doc.getElementById('btn-close-modal') || doc.getElementById('modal-backdrop');
    if (closeBtn) {
      closeBtn.click();
      return true;
    }
  }

  return false;
}

/**
 * Displays a small toast message ("Press back again to exit").
 */
function showExitToast(message = 'Press back again to exit', bridge = activeRouterBridge) {
  if (bridge && typeof bridge.showToast === 'function') {
    bridge.showToast(message, false);
    return;
  }
  if (typeof document === 'undefined' || !document.body) return;
  let toastEl = document.getElementById('au-android-back-toast');
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.id = 'au-android-back-toast';
    toastEl.style.cssText = [
      'position:fixed',
      'left:50%',
      'bottom:88px',
      'transform:translateX(-50%)',
      'background:rgba(15, 18, 28, 0.94)',
      'color:#F8FAFC',
      'border:1px solid rgba(255, 255, 255, 0.14)',
      'border-radius:999px',
      'padding:10px 18px',
      'font-size:13px',
      'font-weight:600',
      'z-index:999999',
      'box-shadow:0 10px 28px rgba(0, 0, 0, 0.45)',
      'pointer-events:none',
      'transition:opacity 0.2s ease'
    ].join(';');
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.style.opacity = '1';
  clearTimeout(toastEl._hideTimer);
  toastEl._hideTimer = setTimeout(() => {
    if (toastEl) toastEl.style.opacity = '0';
  }, EXIT_CONFIRM_WINDOW_MS);
}

function attachHashRouterListeners(bridge) {
  if (typeof window === 'undefined') return;
  activeRouterBridge = bridge;

  // Ensure initial URL has a real hash route and apply it if deep-linked
  const initialHash = window.location.hash;
  if (!initialHash || initialHash === '#' || initialHash === '#/') {
    const startHash = computeHashForState(bridge?.state, bridge?.getFeedSubTab);
    lastKnownHash = startHash;
    try {
      window.history.replaceState({ auHash: startHash, depth: 0 }, '', startHash);
    } catch (_) {}
  } else {
    lastKnownHash = initialHash;
    applyHashRouteToApp(initialHash, bridge);
  }

  if (routerListenersAttached) return;
  routerListenersAttached = true;

  const handleHistoryChange = (event) => {
    if (event && event.state && typeof event.state.depth === 'number') {
      historyDepth = event.state.depth;
    }
    // If the Yuki AI Assistant modal is open when browser/PWA Back is pressed, close it cleanly first
    if (
      (typeof activeRouterBridge?.isYukiOpen === 'function' && activeRouterBridge.isYukiOpen()) ||
      document.getElementById('yuki-assistant-root')
    ) {
      if (typeof activeRouterBridge?.closeYuki === 'function') {
        activeRouterBridge.closeYuki({ skipHistoryBack: true });
      } else {
        document.getElementById('yuki-close-btn')?.click();
      }
      return;
    }
    // If the Community Anime Scout modal is open when browser/PWA Back is pressed, close it cleanly first
    if (
      (typeof activeRouterBridge?.isCommunityBotOpen === 'function' && activeRouterBridge.isCommunityBotOpen()) ||
      document.getElementById('comm-bot-modal-root')
    ) {
      if (typeof activeRouterBridge?.closeCommunityBot === 'function') {
        activeRouterBridge.closeCommunityBot({ skipHistoryBack: true });
      } else {
        document.getElementById('comm-bot-close-btn')?.click();
      }
      return;
    }
    const currentHash = window.location.hash || '#/home';
    if (currentHash === lastKnownHash && !event) return;
    lastKnownHash = currentHash;
    applyHashRouteToApp(currentHash, activeRouterBridge);
  };

  window.addEventListener('popstate', handleHistoryChange);
  window.addEventListener('hashchange', () => {
    const currentHash = window.location.hash || '#/home';
    if (currentHash !== lastKnownHash) {
      lastKnownHash = currentHash;
      applyHashRouteToApp(currentHash, activeRouterBridge);
    }
  });
}

/**
 * Core Android back press handler logic used by `useAndroidBack()`.
 * Exported for direct testing as well as Tauri runtime invocation.
 */
export function createAndroidBackPressHandler(options = {}) {
  let lastBackPressAt = 0;

  return async function handleAndroidBackPress() {
    const bridge = options.bridge || activeRouterBridge;

    // 1. If a modal, sheet, drawer, context menu, or image/reel viewer is open, close it.
    const customCloseModal =
      typeof options.closeModal === 'function' ? options.closeModal() : false;
    if (customCloseModal || closeTopmostModalOrOverlay(bridge)) {
      lastBackPressAt = 0;
      return 'closed-modal';
    }

    // 1b. If user is on an unauthenticated / onboarding auth sub-view, step back to the previous auth step
    if (bridge?.state && (!bridge.state.session || bridge.state.authMode === 'onboard_avatar') && !bridge.state.isGuestMode) {
      const am = String(bridge.state.authMode || 'signin');
      if (am === 'signup' || am === 'forgot_email') {
        lastBackPressAt = 0;
        bridge.state.authMode = 'signin';
        bridge.state.authError = '';
        bridge.state.authInfo = '';
        bridge.renderApp?.();
        return 'navigated-back';
      }
      if (am === 'forgot_otp') {
        lastBackPressAt = 0;
        bridge.state.authMode = 'forgot_email';
        bridge.state.authError = '';
        bridge.state.authInfo = '';
        bridge.renderApp?.();
        return 'navigated-back';
      }
      if (am === 'verify_otp') {
        lastBackPressAt = 0;
        bridge.state.authMode = 'signup';
        bridge.state.authError = '';
        bridge.state.authInfo = '';
        bridge.renderApp?.();
        return 'navigated-back';
      }
      if (am === 'onboard_avatar') {
        lastBackPressAt = 0;
        bridge.state.authMode = 'onboard_username';
        bridge.state.authError = '';
        bridge.state.authInfo = '';
        bridge.renderApp?.();
        return 'navigated-back';
      }
    }

    // 2. Else if the current route is not the home screen, call navigate(-1).
    const currentHash = typeof window !== 'undefined' ? window.location.hash : '#/home';
    const currentTab = bridge?.state?.tab || 'home';
    const onHomeScreen =
      typeof options.isHome === 'function'
        ? Boolean(options.isHome())
        : isHomeRoute(currentHash) && currentTab === 'home';

    if (!onHomeScreen) {
      lastBackPressAt = 0;
      if (typeof options.navigate === 'function') {
        options.navigate(-1);
      } else {
        navigate(-1);
      }
      return 'navigated-back';
    }

    // 3. Else (on the home screen), require a second back press within 2 seconds to exit.
    const now = Date.now();
    if (now - lastBackPressAt < EXIT_CONFIRM_WINDOW_MS) {
      lastBackPressAt = 0;
      try {
        await exit(0);
      } catch (_) {}
      return 'exited';
    }

    lastBackPressAt = now;
    showExitToast('Press back again to exit', bridge);
    return 'prompted-exit';
  };
}

/**
 * Custom hook `useAndroidBack()` — call once in the root App component / root initialization.
 * - Attaches HashRouter history listeners so every screen has its own route.
 * - Checks `window.__TAURI_INTERNALS__` inside `try / catch` so normal web builds never break.
 * - Registers `onBackButtonPress` from '@tauri-apps/api/app' and unregisters it in cleanup
 *   using the returned `PluginListener.unregister()`.
 *
 * @param {object} [options]
 * @returns {() => void} Cleanup function that unregisters the Tauri PluginListener.
 */
export function useAndroidBack(options = {}) {
  if (options && (options.state || options.bridge)) {
    attachHashRouterListeners(options.bridge || options);
  }

  let isCleanedUp = false;
  let pluginListener = null;

  const registerTauriBackHandler = () => {
    if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
      return;
    }

    try {
      const handleBackPress = createAndroidBackPressHandler(
        options?.state ? { bridge: options, ...options } : options
      );

      Promise.resolve(
        onBackButtonPress(() => {
          handleBackPress();
        })
      )
        .then((listener) => {
          if (isCleanedUp) {
            if (listener && typeof listener.unregister === 'function') {
              try {
                listener.unregister();
              } catch (_) {}
            }
          } else {
            pluginListener = listener;
          }
        })
        .catch(() => {
          // Silently ignore if running in a browser or unsupported Tauri target
        });
    } catch (_) {
      // Never break the normal web version
    }
  };

  const cleanup = () => {
    isCleanedUp = true;
    if (pluginListener && typeof pluginListener.unregister === 'function') {
      try {
        pluginListener.unregister();
      } catch (_) {}
      pluginListener = null;
    }
  };

  registerTauriBackHandler();

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', cleanup, { once: true });
  }

  return cleanup;
}

export default useAndroidBack;
