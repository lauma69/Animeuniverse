// ============================================================================
// @tauri-apps/api/app (Tauri v2.9+ ES Module Runtime Bridge)
// Provides `onBackButtonPress` and `exit` from '@tauri-apps/api/app'
// Works both with bundlers and directly in browser / Tauri v2 WebView via importmap.
// ============================================================================

class PluginListener {
  constructor(plugin, event, channelId, customUnregister = null) {
    this.plugin = plugin;
    this.event = event;
    this.channelId = channelId;
    this._customUnregister = customUnregister;
  }

  async unregister() {
    try {
      if (typeof this._customUnregister === 'function') {
        await this._customUnregister();
        return;
      }
      if (
        typeof window !== 'undefined' &&
        window.__TAURI_INTERNALS__ &&
        typeof window.__TAURI_INTERNALS__.invoke === 'function' &&
        this.channelId !== undefined &&
        this.channelId !== null
      ) {
        await window.__TAURI_INTERNALS__.invoke(`plugin:${this.plugin}|remove_listener`, {
          event: this.event,
          channelId: this.channelId
        });
      }
    } catch (_) {
      // Safe no-op if already unregistered or outside Tauri runtime
    }
  }
}

function createTauriChannel(handler) {
  if (typeof window !== 'undefined' && window.__TAURI__?.core?.Channel) {
    return new window.__TAURI__.core.Channel(handler);
  }
  const internals = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__ : null;
  if (internals && typeof internals.transformCallback === 'function') {
    const id = internals.transformCallback((message) => {
      if (typeof handler === 'function') {
        handler(message);
      }
    });
    return {
      id,
      __TAURI_CHANNEL_MARKER__: true,
      toJSON() {
        return `__CHANNEL__:${this.id}`;
      }
    };
  }
  return {
    id: Date.now(),
    __TAURI_CHANNEL_MARKER__: true,
    toJSON() {
      return `__CHANNEL__:${this.id}`;
    }
  };
}

/**
 * Registers a listener for the Android back button / back swipe gesture in Tauri 2.9+.
 * Registering this handler overrides the default Android activity finish behavior.
 *
 * @param {(payload: any) => void} handler
 * @returns {Promise<PluginListener>}
 */
export async function onBackButtonPress(handler) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return new PluginListener('app', 'back-button', null, async () => {});
  }

  // Prefer global Tauri v2.9+ API if injected via withGlobalTauri: true
  const globalOnBack = window.__TAURI__?.app?.onBackButtonPress;
  if (typeof globalOnBack === 'function') {
    const listener = await globalOnBack(handler);
    if (listener && typeof listener.unregister === 'function') {
      return listener;
    }
  }

  const channel = createTauriChannel(handler);
  const invoke = window.__TAURI_INTERNALS__.invoke;

  if (typeof invoke === 'function') {
    try {
      await invoke('plugin:app|register_listener', {
        event: 'back-button',
        handler: channel
      });
      return new PluginListener('app', 'back-button', channel.id);
    } catch (_) {
      // Fallback for alternative Tauri 2 app plugin command naming
      await invoke('plugin:app|on_back_button_press', {
        handler: channel
      });
      return new PluginListener('app', 'back-button', channel.id);
    }
  }

  return new PluginListener('app', 'back-button', channel.id);
}

/**
 * Exits the Tauri application with the given exit code.
 *
 * @param {number} [code=0]
 * @returns {Promise<void>}
 */
export async function exit(code = 0) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return;
  }

  try {
    if (typeof window.__TAURI__?.app?.exit === 'function') {
      await window.__TAURI__.app.exit(code);
      return;
    }
  } catch (_) {}

  try {
    if (typeof window.__TAURI__?.process?.exit === 'function') {
      await window.__TAURI__.process.exit(code);
      return;
    }
  } catch (_) {}

  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (typeof invoke === 'function') {
    try {
      await invoke('plugin:app|exit', { code });
      return;
    } catch (_) {}
    try {
      await invoke('plugin:process|exit', { code });
      return;
    } catch (_) {}
    try {
      await invoke('exit_app', { code });
      return;
    } catch (_) {}
  }
}
