// ============================================================================
// YUKI — Capabilities Dock & Overlay Module (Web / PWA / Tauri)
// Implements the right-stuck curved glass dock (Information, Discord, Settings)
// and full-modal overlay wired 100% to real Yuki & yuki-discord-link endpoints.
// ============================================================================

const YUKI_CAP_AVATAR_RE =
  /^https:\/\/cdn\.discordapp\.com\/avatars\/[0-9]{15,22}\/[a-zA-Z0-9_-]+\.(?:png|webp|jpg|jpeg)(?:\?size=\d+)?$/;

const YUKI_CAP_ICONS = {
  info: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6.6C10.4 5.4 8.5 4.8 6.3 4.8H3.6v12.6h3c2 0 3.9.6 5.4 1.8 1.5-1.2 3.4-1.8 5.4-1.8h3V4.8h-2.7c-2.2 0-4.1.6-5.7 1.8Z"/><path d="M12 6.6v12.6"/></svg>`,
  discord: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 11.7a8.1 8.1 0 0 1-8.7 8.1 8.7 8.7 0 0 1-3.4-.9l-4.9 1.7 1.7-4.6a8 8 0 0 1-1-3.7 8.1 8.1 0 0 1 8.5-8.1 8.1 8.1 0 0 1 7.8 7.5Z"/></svg>`,
  settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h9M19 6h1M4 12h4M14 12h6M4 18h9M19 18h1"/><circle cx="16" cy="6" r="2"/><circle cx="11" cy="12" r="2"/><circle cx="16" cy="18" r="2"/></svg>`,
  bookmark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 4.5h11a1 1 0 0 1 1 1V20l-6.5-4.2L5.5 20V5.5a1 1 0 0 1 1-1Z"/></svg>`,
  play: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M10.2 8.8 15.5 12l-5.3 3.2V8.8Z"/></svg>`,
  home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10.5 12 3.8l8.5 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-4.5v-5.5h-5v5.5H5A1.5 1.5 0 0 1 3.5 19Z"/></svg>`,
  star: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3.6 2.3 5.2 5.6.6-4.2 3.9 1.2 5.5L12 15.9l-4.9 2.9 1.2-5.5L4.1 9.4l5.6-.6L12 3.6Z"/></svg>`,
  layers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 3.5 8 12 12.5 20.5 8 12 3.5Z"/><path d="m3.5 13 8.5 4.5L20.5 13"/></svg>`,
  compass: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="m14.8 9.2-1.5 4.1-4.1 1.5 1.5-4.1 4.1-1.5Z"/></svg>`,
  chart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V11M12 20V4M19 20v-6"/></svg>`,
  memory: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.2 13.7 9 18.5 10.7 13.7 12.4 12 17.2 10.3 12.4 5.5 10.7 10.3 9 12 4.2Z"/><path d="M18.4 16.6 19.2 18.8 21.4 19.6 19.2 20.4 18.4 22.6 17.6 20.4 15.4 19.6 17.6 18.8 18.4 16.6Z"/></svg>`,
  film: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7.5 4.5v15M16.5 4.5v15M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21"/></svg>`,
  chevron: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg>`,
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6 9 12l6 6"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8.5a6 6 0 1 0-12 0c0 6-2.5 6-2.5 7.5h17C20.5 14.5 18 14.5 18 8.5Z"/><path d="M10 19.5a2.2 2.2 0 0 0 4 0"/></svg>`,
  send: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 3 10.8 13.7"/><path d="M21.5 3 15 21l-4.2-7.3L3.5 9.5 21.5 3Z"/></svg>`,
  card: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18M8 15h5"/></svg>`,
  users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M2.8 20a6.2 6.2 0 0 1 12.4 0"/><circle cx="17" cy="9" r="2.4"/><path d="M16 20a5 5 0 0 1 5.2-4.2"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6v6c0 4.4 3.1 7.7 7.5 9 4.4-1.3 7.5-4.6 7.5-9V6L12 3Z"/><path d="m9 12 2.2 2.2L15.5 10"/></svg>`,
  calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3.5v3M16 3.5v3"/></svg>`,
  clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/></svg>`,
  unlink: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13.5a4.5 4.5 0 0 0 6.4 0l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4L11.5 5.6"/><path d="M14 10.5a4.5 4.5 0 0 0-6.4 0L5 13.1a4.5 4.5 0 0 0 6.4 6.4l1.1-1.1"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.2 4.2"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
  cloud: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7.4 18h9.3a3.8 3.8 0 0 0 .6-7.6A5.4 5.4 0 0 0 6.9 9.6 4.2 4.2 0 0 0 7.4 18Z"/></svg>`
};

const YUKI_CAP_TOPICS = {
  library: {
    name: 'Library',
    icon: 'bookmark',
    intro: 'Yuki can manage your Library directly — add titles, update statuses, or bulk-import whole lists in one message.',
    groups: [
      {
        h: 'Browse & Find',
        items: [
          { t: 'View anime by watch status', d: 'List watching, planned, completed, on hold, and dropped entries.' },
          { t: 'Search your Library', d: 'Look up any title in your collection by name or check where you left off.' },
          { t: 'Favourites & recent activity', d: 'Check newly added shows, recently completed titles, and favourites.' }
        ]
      },
      {
        h: 'Manage & Bulk Actions',
        items: [
          { t: 'Add, remove, or change status', d: 'Move titles between Watching, Planned, Completed, On Hold, and Dropped.' },
          { t: 'Bulk add & bulk edit lists', d: 'Paste multiple anime titles at once to add or update them together.' }
        ]
      }
    ]
  },
  episode: {
    name: 'Episode & Progress',
    icon: 'play',
    intro: 'Yuki tracks every episode you watch and updates your completion progress right from chat.',
    groups: [
      {
        h: 'Tracking',
        items: [
          { t: 'Update watched episodes', d: 'Say “I finished episode 8 of Frieren” to update your exact progress.' },
          { t: 'Increment or reset counts', d: 'Mark the next episode watched or jump straight to the latest episode.' },
          { t: 'Completion status sync', d: 'Automatically reflects running, finished, paused, or dropped state.' }
        ]
      }
    ]
  },
  home: {
    name: 'Home Tracking',
    icon: 'home',
    intro: 'Your Home list controls what you are actively following — and serves as the sole source for Discord reminders.',
    groups: [
      {
        h: 'Active Watching',
        items: [
          { t: 'Add or remove Home titles', d: 'Ask Yuki to pin active anime to Home or clear finished shows.' },
          { t: 'Reminder list control', d: 'Only anime currently on your Home list receive Discord episode reminders.' }
        ]
      }
    ]
  },
  ratings: {
    name: 'Ratings & Reviews',
    icon: 'star',
    intro: 'Yuki can update your personal scores and reviews, and show how the community rates a title.',
    groups: [
      {
        h: 'Personal',
        items: [
          { t: 'Rate any anime', d: 'Set or change your personal score for a title directly through chat.' },
          { t: 'Write or edit reviews', d: 'Save short thoughts or full reviews linked to your anime entry.' }
        ]
      },
      {
        h: 'Community',
        items: [
          { t: 'Check community reception', d: 'View overall scores and feedback for titles you are considering.' }
        ]
      }
    ]
  },
  collections: {
    name: 'Custom Collections',
    icon: 'layers',
    intro: 'Yuki can browse, create, and organize the custom lists you build for moods, genres, or watch parties.',
    groups: [
      {
        h: 'Organize',
        items: [
          { t: 'Create & rename collections', d: 'Build new custom lists without leaving the conversation.' },
          { t: 'Add or remove anime', d: 'Sort titles into collections and inspect what belongs to each list.' },
          { t: 'Privacy visibility', d: 'Check or switch whether a collection is private or public.' }
        ]
      }
    ]
  },
  discovery: {
    name: 'Anime Discovery',
    icon: 'compass',
    intro: 'Search the catalogue or ask for tailored suggestions whenever you are deciding what to watch next.',
    groups: [
      {
        h: 'Search & Details',
        items: [
          { t: 'Search anime catalogue', d: 'Find titles by name, mood, genre, or release season.' },
          { t: 'Full anime information', d: 'Pull episode count, genres, synopsis, airing status, and scores.' }
        ]
      },
      {
        h: 'Recommendations',
        items: [
          { t: 'Personalised picks', d: 'Matches titles against your library, ratings, and remembered tastes.' }
        ]
      }
    ]
  },
  statistics: {
    name: 'Statistics & Insights',
    icon: 'chart',
    intro: 'Get a clean summary of your anime habits, counts, averages, and top genres anytime.',
    groups: [
      {
        h: 'Metrics',
        items: [
          { t: 'Entry & franchise totals', d: 'See total library entries, unique franchises, and episodes watched.' },
          { t: 'Status & rating breakdown', d: 'Check watching/completed/planned/dropped counts and average score.' },
          { t: 'Top genres & favourites', d: 'Surface the genres you return to most and your highest-rated shows.' }
        ]
      }
    ]
  },
  memory: {
    name: 'Personal Memory',
    icon: 'memory',
    intro: 'Yuki keeps lightweight notes about what you share so recommendations and chat stay personal.',
    groups: [
      {
        h: 'Remembered',
        items: [
          { t: 'Preferences & style', d: 'Recalls language, personality intensity, and tastes you share.' },
          { t: 'Likes, dislikes & goals', d: 'Remembers favourite genres, tropes, and shows you plan to binge.' },
          { t: 'Conversation context', d: 'Carries recent topics forward naturally between messages.' }
        ]
      }
    ]
  },
  navigation: {
    name: 'Navigation & Reels',
    icon: 'film',
    intro: 'Let Yuki jump straight to pages in Anime Universe or steer Reels playback hands-free.',
    groups: [
      {
        h: 'App Navigation',
        items: [
          { t: 'Open pages & anime details', d: 'Jump to Library, Home, Discover, or a specific anime’s detail page.' }
        ]
      },
      {
        h: 'Reels',
        items: [
          { t: 'Playback controls', d: 'Play, pause, mute, or move to the next and previous reel.' }
        ]
      }
    ]
  },
  discord: {
    name: 'Discord Reminders & DMs',
    icon: 'discord',
    intro: 'Link your Discord account to receive compact poster reminders, personal DMs, and server recommendations.',
    groups: [
      {
        h: 'Home-List Reminders',
        items: [
          { t: 'Airing anime', d: 'Reminder in Discord DM for unwatched episodes in your Home list.' },
          { t: 'Finished anime', d: 'Weekly reminder in Discord DM for unfinished completed series in your Home list. Choose the day in Discord settings or chat.' },
          { t: 'Direct deep-link button', d: 'Tap “Update progress ↗” in Discord to open that exact anime’s detail page.' }
        ]
      },
      {
        h: 'DMs & Server Bot',
        items: [
          { t: 'Personal DMs on request', d: 'Ask Yuki to DM you anime info cards, library summaries, or picks.' },
          { t: 'Discord server /recommend', d: 'Use /recommend in shared servers where Yuki’s bot is installed.' }
        ]
      }
    ]
  }
};

const YUKI_CAP_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const YUKI_CAP_FIXED_TZ = 'Asia/Kolkata';

const YUKI_CAP_AVATAR_GRADIENTS = [
  'linear-gradient(150deg,#D9A7F5,#9C6FD6)',
  'linear-gradient(150deg,#91B9FF,#5B86D6)',
  'linear-gradient(150deg,#F1B985,#D08A4C)',
  'linear-gradient(150deg,#7FE0A8,#3FA973)',
  'linear-gradient(150deg,#F59AC2,#D4709B)'
];

function capEscape(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function capInitial(name) {
  const clean = String(name || 'Y').trim().replace(/^@+/, '');
  return (clean[0] || 'Y').toUpperCase();
}

function capGradientFor(seed) {
  let hash = 0;
  const str = String(seed || '');
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  return YUKI_CAP_AVATAR_GRADIENTS[hash % YUKI_CAP_AVATAR_GRADIENTS.length];
}

function capAvatarInnerHtml(name, avatarUrl) {
  const safeUrl = avatarUrl && YUKI_CAP_AVATAR_RE.test(String(avatarUrl)) ? String(avatarUrl) : '';
  if (safeUrl) {
    return `<img src="${capEscape(safeUrl)}" alt="${capEscape(name)}" />`;
  }
  return capEscape(capInitial(name));
}

export function renderYukiCapabilitiesDockHtml() {
  return `
    <div class="yuki-cap-slot" id="yuki-cap-slot">
      <nav class="yuki-cap-tabs" aria-label="Yuki Capabilities">
        <button type="button" class="yuki-cap-tab is-info" data-yuki-cap-open="info" aria-pressed="false">
          <span class="yuki-cap-ico" aria-hidden="true">${YUKI_CAP_ICONS.info}</span>
          <span class="yuki-cap-label">Information</span>
        </button>
        <button type="button" class="yuki-cap-tab is-discord" data-yuki-cap-open="discord" aria-pressed="false">
          <span class="yuki-cap-ico" aria-hidden="true">${YUKI_CAP_ICONS.discord}</span>
          <span class="yuki-cap-label">Discord</span>
        </button>
        <button type="button" class="yuki-cap-tab is-settings" data-yuki-cap-open="settings" aria-pressed="false">
          <span class="yuki-cap-ico" aria-hidden="true">${YUKI_CAP_ICONS.settings}</span>
          <span class="yuki-cap-label">Settings</span>
        </button>
      </nav>
    </div>`;
}

export function renderYukiCapabilitiesOverlayHtml(languagePresets = []) {
  const langOptions = languagePresets
    .map((p) => `<option value="${capEscape(p.code)}">${capEscape(p.label)}</option>`)
    .join('');

  const dayOptions = YUKI_CAP_DAYS.map((name, idx) => `<option value="${idx}">${name}</option>`).join('');

  return `
    <section class="yuki-cap-overlay" id="yuki-cap-overlay" aria-hidden="true" aria-label="Yuki Capabilities">
      <div class="yuki-cap-ov-top">
        <div class="yuki-cap-ov-title-wrap">
          <button type="button" class="yuki-cap-icon-btn" id="yuki-cap-ov-back" aria-label="Back to chat">
            ${YUKI_CAP_ICONS.back}
          </button>
          <div>
            <span class="yuki-cap-ov-eyebrow">Yuki</span>
            <h2 class="yuki-cap-ov-title">Capabilities</h2>
          </div>
        </div>
        <button type="button" class="yuki-cap-icon-btn" id="yuki-cap-ov-close" aria-label="Close capabilities">
          ${YUKI_CAP_ICONS.close}
        </button>
      </div>

      <nav class="yuki-cap-ov-tabs" role="tablist" aria-label="Capabilities sections">
        <button type="button" class="yuki-cap-tab is-info is-active" role="tab" aria-selected="true" data-yuki-cap-tab="info">
          <span class="yuki-cap-ico" aria-hidden="true">${YUKI_CAP_ICONS.info}</span>
          <span class="yuki-cap-label">Information</span>
        </button>
        <button type="button" class="yuki-cap-tab is-discord" role="tab" aria-selected="false" data-yuki-cap-tab="discord">
          <span class="yuki-cap-ico" aria-hidden="true">${YUKI_CAP_ICONS.discord}</span>
          <span class="yuki-cap-label">Discord</span>
        </button>
        <button type="button" class="yuki-cap-tab is-settings" role="tab" aria-selected="false" data-yuki-cap-tab="settings">
          <span class="yuki-cap-ico" aria-hidden="true">${YUKI_CAP_ICONS.settings}</span>
          <span class="yuki-cap-label">Settings</span>
        </button>
      </nav>

      <div class="yuki-cap-ov-body" id="yuki-cap-ov-body">

        <!-- INFORMATION PANEL -->
        <section class="yuki-cap-panel is-active" id="yuki-cap-panel-info" role="tabpanel">
          <p class="yuki-cap-info-note"><b>Yuki can manage everything listed here</b> — tap any topic to see what it can do.</p>
          <div class="yuki-cap-topics" id="yuki-cap-info-list"></div>
          <div class="yuki-cap-detail" id="yuki-cap-info-detail"></div>
          <p class="yuki-cap-limit-note" id="yuki-cap-limit-note">Outside Yuki’s scope: in-app Friends, in-app 1-on-1 DMs / Feed Chat, and in-app Notifications.</p>
        </section>

        <!-- DISCORD PANEL -->
        <section class="yuki-cap-panel" id="yuki-cap-panel-discord" role="tabpanel">
          <div class="yuki-cap-disc-head">
            <h3>Discord integration</h3>
            <div class="yuki-cap-disc-head-right">
              <span class="yuki-cap-status-pill" id="yuki-cap-disc-status">Checking…</span>
              <button type="button" class="yuki-cap-refresh-btn" id="yuki-cap-disc-refresh" title="Refresh Discord status" aria-label="Refresh Discord status">
                ${YUKI_CAP_ICONS.refresh}
              </button>
            </div>
          </div>

          <div class="yuki-cap-banner" id="yuki-cap-disc-banner" hidden></div>

          <!-- Checking status (prevents "Not connected" flash while verifying) -->
          <div class="yuki-cap-disc-state" id="yuki-cap-disc-loading">
            <div class="yuki-cap-card yuki-cap-loading-card">
              <span class="yuki-cap-spinner" aria-hidden="true"></span>
              <span>Checking your Discord connection…</span>
            </div>
          </div>

          <!-- Resume active OTP shortcut (shown when server already has an unexpired code) -->
          <div class="yuki-cap-resume-card" id="yuki-cap-resume-card" hidden>
            <div class="yuki-cap-resume-text">
              <strong id="yuki-cap-resume-title">Verification code active</strong>
              <span id="yuki-cap-resume-sub">Already received your 6-digit Discord DM?</span>
            </div>
            <button type="button" class="yuki-cap-chip-btn is-accent" id="yuki-cap-resume-btn">Enter code</button>
          </div>

          <!-- Not connected -->
          <div class="yuki-cap-disc-state" id="yuki-cap-disc-off">
            <div class="yuki-cap-card">
              <div class="yuki-cap-connect-head">
                <span class="yuki-cap-ico-box" aria-hidden="true">${YUKI_CAP_ICONS.discord}</span>
                <div>
                  <h2>Connect your Discord</h2>
                  <p>Link your Discord account via DM code to unlock Yuki’s reminders and personal Discord features.</p>
                </div>
              </div>
              <button type="button" class="yuki-cap-btn is-primary" id="yuki-cap-connect-btn">Connect Discord</button>
            </div>

            <div class="yuki-cap-bubble">
              <div class="yuki-cap-bubble-head">${YUKI_CAP_ICONS.cloud} Yuki</div>
              <p>Connect your Discord and I’ll DM you episode reminders for your Home list, finished-anime catch-ups, info cards, and picks. Hmph, don’t miss my reminders!</p>
            </div>

            <div class="yuki-cap-unlock">
              <h3>What you’ll unlock</h3>
              <div class="yuki-cap-feat-grid">
                <div class="yuki-cap-feat">${YUKI_CAP_ICONS.bell} Airing anime reminders</div>
                <div class="yuki-cap-feat">${YUKI_CAP_ICONS.check} Finished-anime reminders</div>
                <div class="yuki-cap-feat">${YUKI_CAP_ICONS.send} Personal Discord DMs</div>
                <div class="yuki-cap-feat">${YUKI_CAP_ICONS.card} Compact poster cards</div>
                <div class="yuki-cap-feat">${YUKI_CAP_ICONS.users} Server /recommend command</div>
                <div class="yuki-cap-feat">${YUKI_CAP_ICONS.play} Direct anime detail links</div>
              </div>
            </div>
          </div>

          <!-- Connected -->
          <div class="yuki-cap-disc-state" id="yuki-cap-disc-on">
            <div class="yuki-cap-card yuki-cap-account-card">
              <div class="yuki-cap-disc-avatar" id="yuki-cap-disc-avatar">Y</div>
              <div class="yuki-cap-acc-meta">
                <span class="yuki-cap-acc-name" id="yuki-cap-disc-name">—</span>
                <span class="yuki-cap-acc-sub" id="yuki-cap-disc-sub">Connected to Yuki</span>
              </div>
              <span class="yuki-cap-verified-pill">${YUKI_CAP_ICONS.check} Verified</span>
            </div>

            <div class="yuki-cap-bubble">
              <div class="yuki-cap-bubble-head">${YUKI_CAP_ICONS.cloud} Yuki</div>
              <p>Hehe, we’re connected now! I’ll watch your Home list and DM you when new episodes drop or finished series need catching up.</p>
            </div>

            <button type="button" class="yuki-cap-btn is-primary is-tall" id="yuki-cap-manage-btn">
              <span class="yuki-cap-btn-row">${YUKI_CAP_ICONS.settings} Manage Discord Features</span>
              <small>Reminders · Schedule · Account</small>
            </button>

            <div class="yuki-cap-unlink-wrap" id="yuki-cap-unlink-wrap">
              <button type="button" class="yuki-cap-link-btn" id="yuki-cap-unlink-btn">Unlink Discord account</button>
              <div class="yuki-cap-confirm-row" id="yuki-cap-unlink-confirm" hidden>
                <span>Stop all Discord reminders and unlink?</span>
                <div class="yuki-cap-confirm-actions">
                  <button type="button" class="yuki-cap-chip-btn" id="yuki-cap-unlink-cancel">Keep</button>
                  <button type="button" class="yuki-cap-chip-btn is-danger" id="yuki-cap-unlink-yes">Unlink</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Connect sub-view: search -> OTP -->
          <div class="yuki-cap-subview" id="yuki-cap-disc-connect">
            <button type="button" class="yuki-cap-back-btn" id="yuki-cap-connect-back">
              ${YUKI_CAP_ICONS.back} Discord
            </button>

            <div class="yuki-cap-cstep" id="yuki-cap-step-search">
              <h2 class="yuki-cap-cstep-title">Find your Discord account</h2>
              <p class="yuki-cap-cstep-sub">Search your username in shared servers — or paste your numeric Discord User ID (15–22 digits). Yuki will DM you a 6-digit code.</p>

              <div class="yuki-cap-search-form">
                <div class="yuki-cap-search-wrap">
                  ${YUKI_CAP_ICONS.search}
                  <input class="yuki-cap-search-input" id="yuki-cap-disc-search" type="text" placeholder="Username, display name, or User ID" autocomplete="off" spellcheck="false" />
                </div>
                <button type="button" class="yuki-cap-search-go" id="yuki-cap-disc-search-btn">Search</button>
              </div>

              <div class="yuki-cap-acc-results" id="yuki-cap-disc-results">
                <div class="yuki-cap-empty-res">Type at least 2 characters to search shared servers, or paste your numeric Discord User ID.</div>
              </div>

              <details class="yuki-cap-id-help">
                <summary>Can’t find your account? How to copy your Discord User ID</summary>
                <ol>
                  <li>In Discord, open <b>Settings → Advanced</b> and turn on <b>Developer Mode</b>.</li>
                  <li>Go to your profile (mobile: tap your avatar bottom-right · desktop: click your avatar bottom-left).</li>
                  <li>Tap <b>Copy User ID</b> (15–22 digits) and paste it into the box above.</li>
                </ol>
              </details>
            </div>

            <div class="yuki-cap-cstep" id="yuki-cap-step-otp" hidden>
              <div class="yuki-cap-card yuki-cap-account-card yuki-cap-selected-acc">
                <div class="yuki-cap-disc-avatar" id="yuki-cap-sel-avatar">?</div>
                <div class="yuki-cap-acc-meta">
                  <span class="yuki-cap-acc-name" id="yuki-cap-sel-name">—</span>
                  <span class="yuki-cap-acc-sub is-ok">Verification code sent to your DMs</span>
                </div>
                <button type="button" class="yuki-cap-change-btn" id="yuki-cap-change-acc">Change</button>
              </div>

              <h2 class="yuki-cap-cstep-title">Enter the verification code</h2>
              <p class="yuki-cap-cstep-sub">Yuki sent a 6-digit code to <b id="yuki-cap-otp-target">your account</b> in Discord DMs. It expires in 5 minutes.</p>

              <div class="yuki-cap-otp" id="yuki-cap-otp-boxes" role="group" aria-label="6-digit verification code">
                <input type="text" inputmode="numeric" maxlength="1" autocomplete="one-time-code" aria-label="Digit 1" />
                <input type="text" inputmode="numeric" maxlength="1" aria-label="Digit 2" />
                <input type="text" inputmode="numeric" maxlength="1" aria-label="Digit 3" />
                <input type="text" inputmode="numeric" maxlength="1" aria-label="Digit 4" />
                <input type="text" inputmode="numeric" maxlength="1" aria-label="Digit 5" />
                <input type="text" inputmode="numeric" maxlength="1" aria-label="Digit 6" />
              </div>

              <div class="yuki-cap-otp-actions">
                <button type="button" class="yuki-cap-btn is-primary" id="yuki-cap-verify-btn" disabled>Verify &amp; Connect</button>
              </div>

              <p class="yuki-cap-otp-hint">
                Didn’t get it? <button type="button" class="yuki-cap-text-btn" id="yuki-cap-resend-otp">Resend code</button>
              </p>
            </div>
          </div>

          <!-- Manage sub-view (real persisted settings only) -->
          <div class="yuki-cap-subview" id="yuki-cap-disc-manage">
            <button type="button" class="yuki-cap-back-btn" id="yuki-cap-manage-back">
              ${YUKI_CAP_ICONS.back} Discord
            </button>

            <div class="yuki-cap-msection">
              <div class="yuki-cap-msection-head">${YUKI_CAP_ICONS.shield}<h3>Account &amp; verification</h3></div>
              <div class="yuki-cap-mcard">
                <div class="yuki-cap-mrow">
                  <div class="yuki-cap-mrow-text">
                    <span class="yuki-cap-mrow-title" id="yuki-cap-manage-name">—</span>
                    <span class="yuki-cap-mrow-sub" id="yuki-cap-manage-sub">Connection verified by Discord</span>
                  </div>
                  <span class="yuki-cap-verified-pill">${YUKI_CAP_ICONS.check} Verified</span>
                </div>
                <div class="yuki-cap-mrow" id="yuki-cap-dm-warn-row" hidden>
                  <div class="yuki-cap-mrow-text">
                    <span class="yuki-cap-mrow-title is-warn">Discord DMs unavailable</span>
                    <span class="yuki-cap-mrow-sub" id="yuki-cap-dm-warn-sub">Enable direct messages from server members in Discord privacy settings.</span>
                  </div>
                </div>
              </div>
            </div>

            <div class="yuki-cap-msection">
              <div class="yuki-cap-msection-head">${YUKI_CAP_ICONS.bell}<h3>Airing anime</h3></div>
              <div class="yuki-cap-mcard">
                <div class="yuki-cap-mrow">
                  <div class="yuki-cap-mrow-text">
                    <span class="yuki-cap-mrow-title">Airing anime</span>
                    <span class="yuki-cap-mrow-sub">Reminder in Discord DM.</span>
                  </div>
                  <label class="yuki-cap-switch" style="--sw-rgb:145,185,255">
                    <input type="checkbox" id="yuki-cap-airing-toggle" aria-label="Airing anime Discord reminders" />
                    <span class="yuki-cap-track"></span>
                  </label>
                </div>
              </div>
            </div>

            <div class="yuki-cap-msection">
              <div class="yuki-cap-msection-head">${YUKI_CAP_ICONS.calendar}<h3>Finished anime</h3></div>
              <div class="yuki-cap-mcard">
                <div class="yuki-cap-mrow">
                  <div class="yuki-cap-mrow-text">
                    <span class="yuki-cap-mrow-title">Finished anime</span>
                    <span class="yuki-cap-mrow-sub">Weekly reminder in Discord DM.</span>
                  </div>
                  <label class="yuki-cap-switch" style="--sw-rgb:145,185,255">
                    <input type="checkbox" id="yuki-cap-finished-toggle" aria-label="Finished anime weekly reminder" />
                    <span class="yuki-cap-track"></span>
                  </label>
                </div>

                <div class="yuki-cap-mrow is-sub">
                  <div class="yuki-cap-mrow-text">
                    <span class="yuki-cap-mrow-title">Reminder day</span>
                    <span class="yuki-cap-mrow-sub">Default: Sunday. Also editable by asking Yuki in chat.</span>
                  </div>
                  <select class="yuki-cap-select" id="yuki-cap-finished-day" aria-label="Finished anime reminder day">${dayOptions}</select>
                </div>
              </div>
            </div>

            <div class="yuki-cap-msection">
              <div class="yuki-cap-msection-head">${YUKI_CAP_ICONS.unlink}<h3>Account unlinking</h3></div>
              <div class="yuki-cap-mcard">
                <div class="yuki-cap-mrow">
                  <div class="yuki-cap-mrow-text">
                    <span class="yuki-cap-mrow-title">Unlink Discord account</span>
                    <span class="yuki-cap-mrow-sub">Removes the connection and stops all Discord messages.</span>
                  </div>
                  <button type="button" class="yuki-cap-chip-btn is-danger" id="yuki-cap-manage-unlink-btn">Unlink</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- SETTINGS PANEL (Yuki-only real preferences) -->
        <section class="yuki-cap-panel" id="yuki-cap-panel-settings" role="tabpanel">
          <p class="yuki-cap-settings-note"><b>These settings only affect Yuki.</b> Profile and app appearance live elsewhere in Anime Universe.</p>

          <div class="yuki-cap-group">
            <h3 class="yuki-cap-group-title">Yuki Preferences</h3>
            <div class="yuki-cap-group-card">
              <div class="yuki-cap-srow">
                <span class="yuki-cap-srow-label">Yuki language</span>
                <div class="yuki-cap-srow-control">
                  <select class="yuki-cap-select" id="yuki-cap-lang-select" aria-label="Yuki language">${langOptions}</select>
                </div>
              </div>
              <div class="yuki-cap-srow">
                <span class="yuki-cap-srow-label">Personality intensity</span>
                <div class="yuki-cap-srow-control">
                  <div class="yuki-cap-seg" id="yuki-cap-intensity-seg" role="group" aria-label="Personality intensity">
                    <button type="button" data-intensity="mild">Mild</button>
                    <button type="button" data-intensity="classic">Classic</button>
                    <button type="button" data-intensity="spicy">Spicy</button>
                  </div>
                </div>
              </div>
              <div class="yuki-cap-srow">
                <span class="yuki-cap-srow-label">Animated expressions</span>
                <div class="yuki-cap-srow-control">
                  <label class="yuki-cap-switch" style="--sw-rgb:241,185,133">
                    <input type="checkbox" id="yuki-cap-animate-toggle" aria-label="Animated expressions" />
                    <span class="yuki-cap-track"></span>
                  </label>
                </div>
              </div>
            </div>
          </div>
        </section>

      </div>
    </section>`;
}

export function createYukiCapabilitiesController(root, deps) {
  if (!root || !deps) return null;

  const overlay = root.querySelector('#yuki-cap-overlay');
  const ovBody = root.querySelector('#yuki-cap-ov-body');
  const ovBack = root.querySelector('#yuki-cap-ov-back');
  const ovClose = root.querySelector('#yuki-cap-ov-close');
  if (!overlay) return null;

  const dockTabs = Array.from(root.querySelectorAll('[data-yuki-cap-open]'));
  const ovTabs = Array.from(root.querySelectorAll('[data-yuki-cap-tab]'));
  const panels = Array.from(root.querySelectorAll('.yuki-cap-panel'));

  const infoList = root.querySelector('#yuki-cap-info-list');
  const infoDetail = root.querySelector('#yuki-cap-info-detail');
  const limitNote = root.querySelector('#yuki-cap-limit-note');

  const discStatus = root.querySelector('#yuki-cap-disc-status');
  const discRefreshBtn = root.querySelector('#yuki-cap-disc-refresh');
  const discBanner = root.querySelector('#yuki-cap-disc-banner');
  const discLoading = root.querySelector('#yuki-cap-disc-loading');
  const discOff = root.querySelector('#yuki-cap-disc-off');
  const discOn = root.querySelector('#yuki-cap-disc-on');
  const discConnect = root.querySelector('#yuki-cap-disc-connect');
  const discManage = root.querySelector('#yuki-cap-disc-manage');
  const resumeCard = root.querySelector('#yuki-cap-resume-card');
  const resumeTitle = root.querySelector('#yuki-cap-resume-title');
  const resumeSub = root.querySelector('#yuki-cap-resume-sub');
  const resumeBtn = root.querySelector('#yuki-cap-resume-btn');
  const discAvatar = root.querySelector('#yuki-cap-disc-avatar');
  const discName = root.querySelector('#yuki-cap-disc-name');
  const discSub = root.querySelector('#yuki-cap-disc-sub');
  const manageName = root.querySelector('#yuki-cap-manage-name');
  const manageSub = root.querySelector('#yuki-cap-manage-sub');
  const dmWarnRow = root.querySelector('#yuki-cap-dm-warn-row');
  const dmWarnSub = root.querySelector('#yuki-cap-dm-warn-sub');

  const connectBtn = root.querySelector('#yuki-cap-connect-btn');
  const connectBack = root.querySelector('#yuki-cap-connect-back');
  const manageBtn = root.querySelector('#yuki-cap-manage-btn');
  const manageBack = root.querySelector('#yuki-cap-manage-back');
  const unlinkBtn = root.querySelector('#yuki-cap-unlink-btn');
  const unlinkConfirm = root.querySelector('#yuki-cap-unlink-confirm');
  const unlinkCancel = root.querySelector('#yuki-cap-unlink-cancel');
  const unlinkYes = root.querySelector('#yuki-cap-unlink-yes');
  const manageUnlinkBtn = root.querySelector('#yuki-cap-manage-unlink-btn');

  const stepSearch = root.querySelector('#yuki-cap-step-search');
  const stepOtp = root.querySelector('#yuki-cap-step-otp');
  const discSearch = root.querySelector('#yuki-cap-disc-search');
  const discSearchBtn = root.querySelector('#yuki-cap-disc-search-btn');
  const discResults = root.querySelector('#yuki-cap-disc-results');
  const selAvatar = root.querySelector('#yuki-cap-sel-avatar');
  const selName = root.querySelector('#yuki-cap-sel-name');
  const otpTarget = root.querySelector('#yuki-cap-otp-target');
  const changeAcc = root.querySelector('#yuki-cap-change-acc');
  const otpInputs = Array.from(root.querySelectorAll('#yuki-cap-otp-boxes input'));
  const verifyBtn = root.querySelector('#yuki-cap-verify-btn');
  const resendBtn = root.querySelector('#yuki-cap-resend-otp');

  const airingToggle = root.querySelector('#yuki-cap-airing-toggle');
  const finishedToggle = root.querySelector('#yuki-cap-finished-toggle');
  const finishedDay = root.querySelector('#yuki-cap-finished-day');

  const langSelect = root.querySelector('#yuki-cap-lang-select');
  const intensitySeg = root.querySelector('#yuki-cap-intensity-seg');
  const animateToggle = root.querySelector('#yuki-cap-animate-toggle');

  let activeCap = 'info';
  let isOpen = false;
  let topicOpen = false;
  let discView = 'root'; // root | connect | manage
  let pendingAccount = null;
  let pendingVerification = null;
  let searchResults = [];
  let searchTimer = null;
  let searchSeq = 0;
  let statusLoadedFor = '';
  let statusInFlight = false;
  let statusLastOkAt = 0;
  let statusLastError = '';
  let busy = false;
  let bannerTimer = null;
  let resendTimer = null;
  let resendUntilMs = 0;

  function updateResendCountdown() {
    if (!resendBtn) return;
    const rem = Math.max(0, Math.ceil((resendUntilMs - Date.now()) / 1000));
    if (rem > 0) {
      resendBtn.disabled = true;
      resendBtn.textContent = `Resend in ${rem}s`;
    } else {
      if (resendTimer) {
        clearInterval(resendTimer);
        resendTimer = null;
      }
      resendBtn.disabled = busy;
      resendBtn.textContent = 'Resend code';
    }
  }

  function startResendCooldown(seconds = 30) {
    const safeSec = Math.max(1, Math.floor(Number(seconds) || 0));
    resendUntilMs = Date.now() + safeSec * 1000;
    if (resendTimer) clearInterval(resendTimer);
    updateResendCountdown();
    resendTimer = setInterval(updateResendCountdown, 500);
  }

  function extractDiscordId(raw) {
    const m = String(raw || '').match(/\b(\d{15,22})\b/);
    return m ? m[1] : '';
  }

  function isPendingValid() {
    if (!pendingVerification?.expires_at) return false;
    return Date.parse(String(pendingVerification.expires_at)) > Date.now();
  }

  function showBanner(msg, kind = 'error') {
    if (!discBanner) return;
    if (bannerTimer) clearTimeout(bannerTimer);
    if (!msg) {
      discBanner.hidden = true;
      discBanner.textContent = '';
      discBanner.className = 'yuki-cap-banner';
      return;
    }
    discBanner.hidden = false;
    discBanner.textContent = msg;
    discBanner.className = `yuki-cap-banner is-${kind}`;
    if (kind === 'ok') {
      bannerTimer = setTimeout(() => {
        discBanner.hidden = true;
      }, 3200);
    }
  }

  function resetTopic() {
    topicOpen = false;
    infoDetail.classList.remove('is-open');
    infoList.classList.remove('is-hidden');
    if (limitNote) limitNote.hidden = false;
    infoDetail.innerHTML = '';
  }

  function openTopic(key) {
    const t = YUKI_CAP_TOPICS[key];
    if (!t) return;
    topicOpen = true;
    infoDetail.innerHTML = `
      <button type="button" class="yuki-cap-back-btn" id="yuki-cap-topic-back">${YUKI_CAP_ICONS.back} Back</button>
      <div class="yuki-cap-detail-hero">
        <div class="yuki-cap-detail-ico" aria-hidden="true">${YUKI_CAP_ICONS[t.icon]}</div>
        <span class="yuki-cap-detail-cap">Yuki can manage this</span>
        <h2>${capEscape(t.name)}</h2>
        <p>${capEscape(t.intro)}</p>
      </div>
      ${t.groups.map((g) => `
        <div class="yuki-cap-dgroup">
          ${g.h ? `<h3>${capEscape(g.h)}</h3>` : ''}
          <ul class="yuki-cap-dlist">
            ${g.items.map((i) => `
              <li>
                <span class="yuki-cap-dmark" aria-hidden="true"></span>
                <div>
                  <strong>${capEscape(i.t)}</strong>
                  ${i.d ? `<em>${capEscape(i.d)}</em>` : ''}
                </div>
              </li>`).join('')}
          </ul>
        </div>`).join('')}
    `;
    infoList.classList.add('is-hidden');
    if (limitNote) limitNote.hidden = true;
    infoDetail.classList.add('is-open');
    infoDetail.querySelector('#yuki-cap-topic-back')?.addEventListener('click', resetTopic);
    if (ovBody) ovBody.scrollTop = 0;
  }

  if (infoList) {
    infoList.innerHTML = Object.entries(YUKI_CAP_TOPICS)
      .map(([key, t]) => `
        <button type="button" class="yuki-cap-topic" data-yuki-cap-topic="${key}">
          <span class="yuki-cap-topic-ico" aria-hidden="true">${YUKI_CAP_ICONS[t.icon]}</span>
          <span class="yuki-cap-topic-name">${capEscape(t.name)}</span>
          <span class="yuki-cap-topic-chev" aria-hidden="true">${YUKI_CAP_ICONS.chevron}</span>
        </button>`)
      .join('');
    infoList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-yuki-cap-topic]');
      if (btn) openTopic(btn.getAttribute('data-yuki-cap-topic'));
    });
  }

  function syncSettingsControls() {
    const s = deps.getSettings();
    const lang = deps.normalizeLanguage(s.preferred_language) || 'en';
    if (langSelect) {
      if (!Array.from(langSelect.options).some((o) => o.value === lang)) {
        const opt = document.createElement('option');
        opt.value = lang;
        opt.textContent = lang;
        langSelect.appendChild(opt);
      }
      langSelect.value = lang;
    }
    const intensity = ['mild', 'classic', 'spicy'].includes(s.personality_intensity)
      ? s.personality_intensity
      : 'classic';
    intensitySeg?.querySelectorAll('button').forEach((btn) => {
      const on = btn.getAttribute('data-intensity') === intensity;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (animateToggle) animateToggle.checked = s.animate_expressions !== false;
  }

  function syncReminderScheduleControls() {
    const s = deps.getSettings();
    const finEnabled = s.finished_reminder_enabled !== false;
    const finDay = typeof s.finished_reminder_day === 'number' && s.finished_reminder_day >= 0 && s.finished_reminder_day <= 6
      ? Math.floor(s.finished_reminder_day)
      : 0;

    if (finishedToggle) finishedToggle.checked = finEnabled;
    if (finishedDay) {
      finishedDay.value = String(finDay);
      finishedDay.disabled = !finEnabled;
    }
  }

  function syncDiscordDom() {
    const df = deps.getDiscordFlow();
    const linked = Boolean(df.linked && df.link);
    const signedIn = Boolean(deps.getSession()?.accessToken);
    const isInitialCheck = signedIn && df.linked === null && statusInFlight;
    const isUnknownError = signedIn && df.linked === null && !statusInFlight && Boolean(statusLastError);

    if (discStatus) {
      discStatus.classList.toggle('is-connected', linked);
      discStatus.classList.toggle('is-error', isUnknownError);
      discStatus.textContent = !signedIn
        ? 'Sign in required'
        : isInitialCheck
        ? 'Checking…'
        : isUnknownError
        ? 'Check failed'
        : linked
        ? 'Connected'
        : df.linked === false
        ? 'Not connected'
        : 'Checking…';
    }

    if (discRefreshBtn) {
      discRefreshBtn.disabled = statusInFlight || !signedIn;
      discRefreshBtn.classList.toggle('is-spinning', statusInFlight);
    }

    if (discLoading) discLoading.classList.toggle('is-on', discView === 'root' && isInitialCheck);

    if (resumeCard) {
      const showResume = !linked && isPendingValid() && (discView === 'root' || (discView === 'connect' && stepSearch && !stepSearch.hidden));
      resumeCard.hidden = !showResume;
      if (showResume) {
        const who = pendingVerification.discord_display_name || pendingVerification.discord_username || 'your Discord';
        if (resumeTitle) resumeTitle.textContent = `Code active for ${who}`;
        if (resumeSub) resumeSub.textContent = 'Already got the 6-digit DM? Enter it directly.';
      }
    }

    if (discView === 'root') {
      discOff.classList.toggle('is-on', !linked && !isInitialCheck);
      discOn.classList.toggle('is-on', linked);
      discConnect.classList.remove('is-open');
      discManage.classList.remove('is-open');
    } else if (discView === 'connect' && !linked) {
      discOff.classList.remove('is-on');
      discOn.classList.remove('is-on');
      discConnect.classList.add('is-open');
      discManage.classList.remove('is-open');
    } else if (discView === 'manage' && linked) {
      discOff.classList.remove('is-on');
      discOn.classList.remove('is-on');
      discConnect.classList.remove('is-open');
      discManage.classList.add('is-open');
    } else {
      discView = 'root';
      discOff.classList.toggle('is-on', !linked && !isInitialCheck);
      discOn.classList.toggle('is-on', linked);
      discConnect.classList.remove('is-open');
      discManage.classList.remove('is-open');
    }

    if (linked && df.link) {
      const link = df.link;
      const display = link.discord_display_name || link.discord_username || 'Discord User';
      const handle = link.discord_username ? `@${link.discord_username}` : link.discord_id_masked || 'Connected to Yuki';
      if (discName) discName.textContent = display;
      if (discSub) discSub.textContent = handle;
      if (manageName) manageName.textContent = `${display}${link.discord_username ? ` (@${link.discord_username})` : ''}`;
      if (manageSub) manageSub.textContent = link.discord_id_masked ? `Verified · ID ${link.discord_id_masked}` : 'Connection verified by Discord';
      if (discAvatar) {
        discAvatar.style.background = capGradientFor(link.discord_username || display);
        discAvatar.innerHTML = capAvatarInnerHtml(display, link.discord_avatar_url);
      }
      if (airingToggle) airingToggle.checked = link.reminders_enabled !== false;
      if (dmWarnRow) {
        const dmBlocked = link.dm_available === false;
        dmWarnRow.hidden = !dmBlocked;
        if (dmBlocked && dmWarnSub && link.last_dm_error) {
          dmWarnSub.textContent = link.last_dm_error;
        }
      }
    }

    syncReminderScheduleControls();
  }

  async function refreshDiscordStatus(force = false) {
    const session = deps.getSession();
    const uid = session?.userId || '';
    if (!session?.accessToken) {
      if (isOpen && activeCap === 'discord') {
        showBanner('Sign in to Anime Universe to connect or manage Discord.', 'info');
      }
      syncDiscordDom();
      return;
    }
    if (statusInFlight) return;
    const isFresh =
      statusLoadedFor === uid &&
      deps.getDiscordFlow().linked !== null &&
      Date.now() - statusLastOkAt < 15_000;
    if (!force && isFresh) {
      syncDiscordDom();
      return;
    }

    statusInFlight = true;
    statusLastError = '';
    if (isOpen && activeCap === 'discord') syncDiscordDom();

    let res;
    try {
      res = await deps.callDiscordLink({ action: 'status' });
    } finally {
      statusInFlight = false;
    }

    if (!res?.ok) {
      statusLastError = res?.error || 'Could not load Discord connection status.';
      // Never wipe a previously verified connected state on a transient failure
      if (isOpen && activeCap === 'discord') {
        showBanner(`${statusLastError} Tap the refresh icon to retry.`, 'error');
      }
      syncDiscordDom();
      return;
    }

    statusLoadedFor = uid;
    statusLastOkAt = Date.now();
    statusLastError = '';

    const df = deps.getDiscordFlow();
    df.statusCheckedForUserId = uid;
    df.botConfigured = res.bot_configured !== false;
    df.linked = Boolean(res.linked);
    df.link = res.link || null;
    pendingVerification = res.pending_verification || null;

    if (df.linked) {
      deps.onDiscordLinked?.(df.link);
      pendingVerification = null;
    }

    const patch = {};
    if (typeof res.finished_reminder_enabled === 'boolean') patch.finished_reminder_enabled = res.finished_reminder_enabled;
    if (typeof res.finished_reminder_day === 'number') patch.finished_reminder_day = res.finished_reminder_day;
    if (typeof res.finished_reminder_hour === 'number') patch.finished_reminder_hour = res.finished_reminder_hour;
    if (typeof res.finished_reminder_minute === 'number') patch.finished_reminder_minute = res.finished_reminder_minute;
    if (Object.keys(patch).length) deps.mergeLocalSettings(patch);

    if (isOpen && activeCap === 'discord') {
      if (!df.botConfigured && !df.linked) {
        showBanner('Yuki’s Discord bot token is not configured on the server yet.', 'info');
      } else if (discBanner?.classList.contains('is-error') || discBanner?.classList.contains('is-info')) {
        showBanner('');
      }
    }
    syncDiscordDom();
  }

  function setActiveCap(cap, shouldOpen = true) {
    activeCap = cap;
    dockTabs.forEach((tab) => {
      const on = tab.getAttribute('data-yuki-cap-open') === cap;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ovTabs.forEach((tab) => {
      const on = tab.getAttribute('data-yuki-cap-tab') === cap;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    panels.forEach((p) => {
      p.classList.toggle('is-active', p.id === `yuki-cap-panel-${cap}`);
    });
    if (shouldOpen) {
      isOpen = true;
      overlay.classList.add('is-open');
      overlay.setAttribute('aria-hidden', 'false');
      if (ovBody) ovBody.scrollTop = 0;
    }
    if (cap === 'settings') syncSettingsControls();
    if (cap === 'discord') {
      syncDiscordDom();
      refreshDiscordStatus(deps.getDiscordFlow().linked === null);
    }
  }

  function closeOverlay() {
    isOpen = false;
    overlay.classList.remove('is-open');
    overlay.setAttribute('aria-hidden', 'true');
    resetTopic();
    discView = 'root';
    if (unlinkConfirm) unlinkConfirm.hidden = true;
    showBanner('');
    dockTabs.forEach((tab) => {
      tab.classList.remove('is-active');
      tab.setAttribute('aria-pressed', 'false');
    });
  }

  function handleBack() {
    if (!isOpen) return false;
    if (activeCap === 'info' && topicOpen) {
      resetTopic();
      return true;
    }
    if (activeCap === 'discord' && discView !== 'root') {
      discView = 'root';
      showBanner('');
      syncDiscordDom();
      return true;
    }
    closeOverlay();
    return true;
  }

  dockTabs.forEach((tab) => {
    tab.addEventListener('click', () => setActiveCap(tab.getAttribute('data-yuki-cap-open'), true));
  });
  ovTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      resetTopic();
      discView = 'root';
      if (unlinkConfirm) unlinkConfirm.hidden = true;
      showBanner('');
      setActiveCap(tab.getAttribute('data-yuki-cap-tab'), true);
    });
  });
  ovBack?.addEventListener('click', handleBack);
  ovClose?.addEventListener('click', closeOverlay);

  // ── Discord Search → OTP flow (100% real yuki-discord-link) ───────────────
  function resetOtp() {
    otpInputs.forEach((i) => {
      i.value = '';
      i.classList.remove('is-filled');
    });
    updateVerifyBtn();
  }

  function updateVerifyBtn() {
    if (!verifyBtn) return;
    verifyBtn.disabled = busy || !otpInputs.every((i) => i.value.length === 1);
  }

  function showConnectStep(step) {
    const isSearch = step === 'search';
    if (stepSearch) stepSearch.hidden = !isSearch;
    if (stepOtp) stepOtp.hidden = isSearch;
    if (isSearch) {
      pendingAccount = null;
      resetOtp();
    }
  }

  function renderDirectIdRow(rawId) {
    discResults.innerHTML = `
      <button type="button" class="yuki-cap-acc-row" data-direct-id="${capEscape(rawId)}">
        <span class="yuki-cap-acc-mini" style="background:${capGradientFor(rawId)}">#</span>
        <span class="yuki-cap-acc-row-meta">
          <span class="yuki-cap-acc-row-name">Discord User ID</span>
          <span class="yuki-cap-acc-row-tag">${capEscape(rawId)}</span>
        </span>
        <span class="yuki-cap-acc-row-go">Send code</span>
      </button>`;
  }

  function formatCapWait(sec) {
    const s = Math.max(1, Math.ceil(Number(sec) || 0));
    if (s >= 3600) return `${Math.ceil(s / 3600)}h`;
    if (s >= 120) return `${Math.ceil(s / 60)}m`;
    return `${s}s`;
  }

  function openOtpStepFromPending(pv) {
    if (!pv) return;
    const finalName = pv.discord_display_name || pv.discord_username || 'Your Discord account';
    const finalUser = pv.discord_username || '';
    const fullLabel = finalUser ? `${finalName} (@${finalUser})` : finalName;
    if (pv.discord_user_id) {
      pendingAccount = {
        id: String(pv.discord_user_id),
        display_name: finalName,
        username: finalUser,
        avatar_url: pendingAccount?.id === String(pv.discord_user_id) ? pendingAccount.avatar_url || null : null
      };
    }
    if (selAvatar) {
      selAvatar.style.background = capGradientFor(finalUser || finalName);
      selAvatar.innerHTML = capAvatarInnerHtml(finalName, pendingAccount?.avatar_url || null);
    }
    if (selName) selName.textContent = fullLabel;
    if (otpTarget) otpTarget.textContent = fullLabel;
    discView = 'connect';
    resetOtp();
    showConnectStep('otp');
    syncDiscordDom();
    if (Number(pv.retry_after_seconds) > 0 && Number(pv.retry_after_seconds) <= 120) {
      startResendCooldown(Number(pv.retry_after_seconds));
    } else {
      updateResendCountdown();
    }
    setTimeout(() => otpInputs[0]?.focus(), 60);
  }

  async function runMemberSearch(rawQuery) {
    const q = String(rawQuery || '').trim();
    const directId = extractDiscordId(q);
    if (directId) {
      searchResults = [];
      renderDirectIdRow(directId);
      return;
    }
    const clean = q.replace(/^@+/, '').trim();
    if (clean.length < 2) {
      searchResults = [];
      discResults.innerHTML = `<div class="yuki-cap-empty-res">Type at least 2 characters to search shared servers, or paste your numeric Discord User ID.</div>`;
      return;
    }
    const mySeq = ++searchSeq;
    discResults.innerHTML = `<div class="yuki-cap-empty-res">Searching shared servers…</div>`;
    if (discSearchBtn) discSearchBtn.disabled = true;
    let res;
    try {
      res = await deps.callDiscordLink({ action: 'search_member', query: clean });
    } finally {
      if (discSearchBtn) discSearchBtn.disabled = false;
    }
    if (mySeq !== searchSeq) return;
    if (!res?.ok) {
      discResults.innerHTML = `<div class="yuki-cap-empty-res is-err">${capEscape(res?.error || 'Could not search Discord right now.')}</div>`;
      return;
    }
    const members = Array.isArray(res.members) ? res.members : [];
    searchResults = members;
    if (!members.length) {
      const note = res.note ? ` ${res.note}` : '';
      discResults.innerHTML = `<div class="yuki-cap-empty-res">No members matched “${capEscape(clean)}”.${capEscape(note)}</div>`;
      return;
    }
    discResults.innerHTML = members
      .map((m, idx) => {
        const display = m.display_name || m.username || 'Discord User';
        const tagParts = [m.username ? `@${m.username}` : m.id, m.guild_name || ''].filter(Boolean);
        return `
          <button type="button" class="yuki-cap-acc-row" data-member-idx="${idx}">
            <span class="yuki-cap-acc-mini" style="background:${capGradientFor(m.id || display)}">${capAvatarInnerHtml(display, m.avatar_url)}</span>
            <span class="yuki-cap-acc-row-meta">
              <span class="yuki-cap-acc-row-name">${capEscape(display)}</span>
              <span class="yuki-cap-acc-row-tag">${capEscape(tagParts.join(' · '))}</span>
            </span>
            <span class="yuki-cap-acc-row-go">Select</span>
          </button>`;
      })
      .join('');
  }

  async function requestCodeForAccount(acc) {
    if (!acc?.id || busy) return;
    busy = true;
    showBanner('');
    const label = acc.display_name || acc.username || `ID ${acc.id}`;
    if (discResults) {
      discResults.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    }
    let res;
    try {
      res = await deps.callDiscordLink({ action: 'request_code', discord_user_id: acc.id });
    } finally {
      busy = false;
      if (discResults) {
        discResults.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
      updateResendCountdown();
    }
    if (!res?.ok) {
      if (res?.code === 'RATE_LIMITED') {
        const waitSec = Number(res.retryAfter || res.data?.retry_after_seconds || 30);
        const pv = res.data?.pending_verification || null;
        if (pv) {
          pendingVerification = pv;
        }
        if (acc?.id) {
          pendingAccount = {
            id: acc.id,
            display_name: pv?.discord_display_name || acc.display_name || label,
            username: pv?.discord_username || acc.username || '',
            avatar_url: acc.avatar_url || null
          };
        }
        if (waitSec > 0 && waitSec <= 120) startResendCooldown(waitSec);
        showBanner(
          res.error || `Please wait ${formatCapWait(waitSec)} before requesting another code.`,
          'info'
        );
        if (isPendingValid()) {
          openOtpStepFromPending(pendingVerification);
        } else if (waitSec > 0 && waitSec <= 120 && acc?.id) {
          openOtpStepFromPending({
            discord_user_id: acc.id,
            discord_display_name: acc.display_name || label,
            discord_username: acc.username || '',
            expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
            retry_after_seconds: waitSec
          });
        }
        return;
      }
      if (res?.code === 'DISCORD_ALREADY_LINKED') {
        showBanner(res.error || 'That Discord account is already linked.', 'error');
        refreshDiscordStatus(true);
        return;
      }
      const msg = res?.code === 'DMS_CLOSED'
        ? 'Your Discord DMs are closed. Enable “Allow direct messages from server members” in Discord privacy settings, then try again.'
        : res?.error || 'Could not send the verification DM.';
      showBanner(msg, 'error');
      return;
    }
    const pv = res.pending_verification || {};
    pendingVerification = pv;
    const finalName = pv.discord_display_name || acc.display_name || pv.discord_username || label;
    const finalUser = pv.discord_username || acc.username || '';
    pendingAccount = {
      id: acc.id,
      display_name: finalName,
      username: finalUser,
      avatar_url: acc.avatar_url || null
    };
    if (selAvatar) {
      selAvatar.style.background = capGradientFor(acc.id || finalName);
      selAvatar.innerHTML = capAvatarInnerHtml(finalName, pendingAccount.avatar_url);
    }
    const fullLabel = finalUser ? `${finalName} (@${finalUser})` : finalName;
    if (selName) selName.textContent = fullLabel;
    if (otpTarget) otpTarget.textContent = fullLabel;
    resetOtp();
    showConnectStep('otp');
    syncDiscordDom();
    startResendCooldown(Number(pv.retry_after_seconds || 30));
    setTimeout(() => otpInputs[0]?.focus(), 60);
    showBanner('6-digit code sent to your Discord DMs.', 'ok');
  }

  discRefreshBtn?.addEventListener('click', () => refreshDiscordStatus(true));
  resumeBtn?.addEventListener('click', () => {
    if (isPendingValid()) {
      showBanner('');
      openOtpStepFromPending(pendingVerification);
    }
  });

  connectBtn?.addEventListener('click', () => {
    if (!deps.getSession()?.accessToken) {
      showBanner('Sign in to Anime Universe first to connect Discord.', 'error');
      return;
    }
    showBanner('');
    discView = 'connect';
    showConnectStep('search');
    syncDiscordDom();
    if (discSearch) {
      discSearch.value = '';
      setTimeout(() => discSearch.focus(), 80);
    }
    runMemberSearch('');
    if (ovBody) ovBody.scrollTop = 0;
  });

  connectBack?.addEventListener('click', () => {
    discView = 'root';
    showBanner('');
    syncDiscordDom();
  });

  discSearch?.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runMemberSearch(discSearch.value), 450);
  });
  discSearch?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (searchTimer) clearTimeout(searchTimer);
      runMemberSearch(discSearch.value);
    }
  });
  discSearchBtn?.addEventListener('click', () => {
    if (searchTimer) clearTimeout(searchTimer);
    runMemberSearch(discSearch?.value || '');
  });

  discResults?.addEventListener('click', (e) => {
    const directBtn = e.target.closest('[data-direct-id]');
    if (directBtn) {
      requestCodeForAccount({ id: directBtn.getAttribute('data-direct-id'), display_name: '', username: '' });
      return;
    }
    const row = e.target.closest('[data-member-idx]');
    if (!row) return;
    const acc = searchResults[Number(row.getAttribute('data-member-idx'))];
    if (acc?.id) requestCodeForAccount(acc);
  });

  changeAcc?.addEventListener('click', () => {
    showBanner('');
    showConnectStep('search');
    syncDiscordDom();
    setTimeout(() => discSearch?.focus(), 60);
  });

  otpInputs.forEach((inp, idx) => {
    inp.addEventListener('input', () => {
      const digit = inp.value.replace(/\D/g, '').slice(-1);
      inp.value = digit;
      inp.classList.toggle('is-filled', Boolean(digit));
      if (digit && idx < otpInputs.length - 1) otpInputs[idx + 1].focus();
      updateVerifyBtn();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !inp.value && idx > 0) {
        otpInputs[idx - 1].focus();
        otpInputs[idx - 1].value = '';
        otpInputs[idx - 1].classList.remove('is-filled');
        updateVerifyBtn();
      }
      if (e.key === 'ArrowLeft' && idx > 0) otpInputs[idx - 1].focus();
      if (e.key === 'ArrowRight' && idx < otpInputs.length - 1) otpInputs[idx + 1].focus();
      if (e.key === 'Enter' && otpInputs.every((i) => i.value.length === 1)) {
        e.preventDefault();
        verifyBtn?.click();
      }
    });
    inp.addEventListener('paste', (e) => {
      e.preventDefault();
      const digits = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6).split('');
      digits.forEach((d, i) => {
        if (otpInputs[i]) {
          otpInputs[i].value = d;
          otpInputs[i].classList.add('is-filled');
        }
      });
      updateVerifyBtn();
      otpInputs[Math.min(digits.length, otpInputs.length - 1)]?.focus();
    });
  });

  verifyBtn?.addEventListener('click', async () => {
    const code = otpInputs.map((i) => i.value).join('');
    if (!/^\d{6}$/.test(code) || busy) return;
    busy = true;
    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Verifying…';
    showBanner('');
    let res;
    try {
      res = await deps.callDiscordLink({ action: 'verify_code', code });
    } finally {
      busy = false;
      verifyBtn.textContent = 'Verify & Connect';
      updateVerifyBtn();
    }
    if (!res?.ok || !res.link) {
      if (res?.code === 'DISCORD_ALREADY_LINKED') {
        refreshDiscordStatus(true);
      }
      showBanner(res?.error || 'Verification failed. Double-check the 6-digit code.', 'error');
      return;
    }
    const df = deps.getDiscordFlow();
    df.linked = true;
    df.link = res.link;
    df.step = 'idle';
    pendingVerification = null;
    statusLoadedFor = deps.getSession()?.userId || '';
    statusLastOkAt = Date.now();
    discView = 'root';
    showConnectStep('search');
    deps.onDiscordLinked?.(res.link);
    showBanner('Discord account connected to Yuki!', 'ok');
    syncDiscordDom();
  });

  resendBtn?.addEventListener('click', async () => {
    if (busy || Date.now() < resendUntilMs) return;
    if (!pendingAccount?.id) {
      showBanner('Select your Discord account again to request a new code.', 'info');
      showConnectStep('search');
      syncDiscordDom();
      return;
    }
    resendBtn.disabled = true;
    resendBtn.textContent = 'Sending…';
    await requestCodeForAccount(pendingAccount);
  });

  // ── Connected Manage & Unlink ─────────────────────────────────────────────
  manageBtn?.addEventListener('click', () => {
    showBanner('');
    discView = 'manage';
    syncDiscordDom();
    if (ovBody) ovBody.scrollTop = 0;
  });
  manageBack?.addEventListener('click', () => {
    discView = 'root';
    showBanner('');
    syncDiscordDom();
  });

  async function doUnlink() {
    if (busy) return;
    busy = true;
    showBanner('');
    let res;
    try {
      res = await deps.callDiscordLink({ action: 'unlink' });
    } finally {
      busy = false;
    }
    if (!res.ok) {
      showBanner(res.error || 'Could not unlink Discord right now.', 'error');
      return;
    }
    const df = deps.getDiscordFlow();
    df.linked = false;
    df.link = null;
    df.step = 'idle';
    discView = 'root';
    if (unlinkConfirm) unlinkConfirm.hidden = true;
    deps.onDiscordUnlinked?.();
    showBanner('Discord account unlinked.', 'ok');
    syncDiscordDom();
  }

  unlinkBtn?.addEventListener('click', () => {
    if (unlinkConfirm) unlinkConfirm.hidden = false;
  });
  unlinkCancel?.addEventListener('click', () => {
    if (unlinkConfirm) unlinkConfirm.hidden = true;
  });
  unlinkYes?.addEventListener('click', doUnlink);
  manageUnlinkBtn?.addEventListener('click', doUnlink);

  // Airing reminder toggle (fixed IST behind the scenes)
  airingToggle?.addEventListener('change', async () => {
    const nextVal = Boolean(airingToggle.checked);
    airingToggle.disabled = true;
    const res = await deps.callDiscordLink({
      action: 'update_prefs',
      reminders_enabled: nextVal,
      timezone: YUKI_CAP_FIXED_TZ
    });
    airingToggle.disabled = false;
    if (!res.ok || !res.link) {
      airingToggle.checked = !nextVal;
      showBanner(res.error || 'Could not update airing reminder setting.', 'error');
      return;
    }
    deps.getDiscordFlow().link = res.link;
    showBanner(nextVal ? 'Airing anime reminders enabled.' : 'Airing anime reminders paused.', 'ok');
  });

  // Finished anime weekly schedule (day only; time & IST fixed behind the scenes)
  async function saveFinishedPatch(patch, okMsg) {
    if (finishedToggle) finishedToggle.disabled = true;
    if (finishedDay) finishedDay.disabled = true;
    const res = await deps.saveFinishedReminderPrefs({
      ...patch,
      finished_reminder_hour: 0,
      finished_reminder_minute: 1
    });
    if (finishedToggle) finishedToggle.disabled = false;
    syncReminderScheduleControls();
    if (!res?.ok) {
      showBanner(res?.error || 'Could not save finished-anime reminder schedule.', 'error');
      return;
    }
    showBanner(okMsg, 'ok');
  }

  finishedToggle?.addEventListener('change', () => {
    const nextOn = Boolean(finishedToggle.checked);
    saveFinishedPatch(
      { finished_reminder_enabled: nextOn },
      nextOn ? 'Finished-anime weekly reminder enabled.' : 'Finished-anime weekly reminder paused.'
    );
  });

  finishedDay?.addEventListener('change', () => {
    const dayIdx = Number(finishedDay.value);
    if (!Number.isInteger(dayIdx) || dayIdx < 0 || dayIdx > 6) return;
    saveFinishedPatch(
      { finished_reminder_day: dayIdx },
      `Finished-anime reminder moved to ${YUKI_CAP_DAYS[dayIdx]}.`
    );
  });

  // ── Settings panel (Yuki-only real preferences) ───────────────────────────
  langSelect?.addEventListener('change', () => {
    if (langSelect.value) deps.selectLanguage(langSelect.value);
  });

  intensitySeg?.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.getAttribute('data-intensity');
      if (!['mild', 'classic', 'spicy'].includes(val)) return;
      intensitySeg.querySelectorAll('button').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      deps.updateSettings({ personality_intensity: val });
    });
  });

  animateToggle?.addEventListener('change', () => {
    deps.updateSettings({ animate_expressions: Boolean(animateToggle.checked) });
  });

  syncSettingsControls();
  syncReminderScheduleControls();

  return {
    isOpen: () => isOpen,
    open: (cap = 'info') => setActiveCap(cap, true),
    close: closeOverlay,
    handleBack,
    refreshStatus: (force = false) => refreshDiscordStatus(force),
    sync: () => {
      syncSettingsControls();
      if (isOpen && activeCap === 'discord') syncDiscordDom();
    },
    destroy: () => {
      if (searchTimer) clearTimeout(searchTimer);
      if (bannerTimer) clearTimeout(bannerTimer);
      if (resendTimer) clearInterval(resendTimer);
    }
  };
}
