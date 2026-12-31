const CACHE_NAME = 'anime-universe-pwa-v2.99.73';
const EMOJI_CACHE_NAME = 'community-emoji-cache-v1';
const EMOJI_FOLDER_CACHE_NAME = 'au-emoji-folder-cache-v1';
const REACTION_VIDEO_CACHE_NAME = 'rating-reaction-video-cache-v1';
const PFP_CACHE_NAME = 'au-profile-pictures-cache-v1';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/feed.css',
  '/messages.css',
  '/pfp-manager.css',
  '/assets-bundle.js',
  '/tauri-api-app.js',
  '/useAndroidBack.js',
  '/anime-taste-engine.js',
  '/anime-taste.js',
  '/vtuber-rating.js',
  '/community-bot.js',
  '/yuki-assistant.js',
  '/yuki-capabilities.js',
  '/explore-hub.js',
  '/app.js',
  '/feed.js',
  '/feed-reels.js',
  '/feed-chat.js',
  '/messages-service.js',
  '/messages.js',
  '/dm-e2ee-store.js',
  '/dm-e2ee.js',
  '/vendor/vodozemac/yan_e2ee.js',
  '/vendor/vodozemac/yan_e2ee_bg.wasm',
  '/pfp-manager.js',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/assets/img_login_mascot.png',
  '/assets/sandrone/sandrone.png',
  '/assets/aistudio/sleepy_05ef3b19.png',
  '/assets/aistudio/what_d40199d3.png',
  '/assets/aistudio/surprised_c68b6a3f.png',
  '/assets/aistudio/here_c80bf7f0.png',
  '/assets/avatar_1.png',
  '/assets/avatar_2.png',
  '/assets/avatar_3.png',
  '/assets/avatar_4.png',
  '/assets/avatar_5.png',
  '/assets/avatar_6.png',
  '/assets/avatar_7.png',
  '/assets/avatar_8.png',
  '/assets/avatar_9.png',
  '/assets/frames/frame_1.png',
  '/assets/frames/frame_2.png',
  '/assets/frames/frame_3.png',
  '/assets/frames/frame_4.png',
  '/assets/frames/frame_5.png',
  '/assets/frames/frame_6.png',
  '/assets/frames/frame_7.png',
  '/assets/frames/frame_8.png',
  '/assets/frames/frame_9.png',
  '/assets/frames/frame_10.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== EMOJI_CACHE_NAME && key !== EMOJI_FOLDER_CACHE_NAME && key !== REACTION_VIDEO_CACHE_NAME && key !== PFP_CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = { body: event.data ? event.data.text() : '' };
  }
  const title = payload.title || 'Anime Universe';
  const body = payload.body || 'You have a new community notification.';
  const data = payload.data || {};
  const notifId = data.notificationId || data.notification_id || '';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const focusedClient = clientList.find(
        (c) => c && c.focused && c.visibilityState === 'visible'
      );
      if (focusedClient) {
        focusedClient.postMessage({
          type: 'AU_FOREGROUND_PUSH',
          payload: { title, body, data }
        });
        return undefined;
      }
      return self.registration.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: notifId ? `au-notif-${notifId}` : 'au-notif',
        renotify: Boolean(notifId),
        data
      });
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ type: 'AU_NOTIFICATION_CLICK', data });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/');
      }
      return undefined;
    })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const proxiedTarget = url.pathname === '/api/image-proxy' ? (url.searchParams.get('url') || '') : '';
  const isPfpRequest =
    /\/storage\/v1\/object\/public\/profile[_-]pictures\//i.test(url.pathname) ||
    /\/storage\/v1\/object\/public\/profile[_-]pictures\//i.test(proxiedTarget);
  if (isPfpRequest) {
    event.respondWith(
      caches.open(PFP_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const net = await fetch(request);
        if (net && net.status === 200) {
          cache.put(request, net.clone()).catch(() => {});
        }
        return net;
      })
    );
    return;
  }
  if (/\/storage\/v1\/object\/public\/(?:community[_-]emojis|yuki[_-]bot[_-]emojis|avatars|rating[_-]reaction)\//i.test(url.pathname)) {
    const bucketCacheName = /\/rating[_-]reaction\//i.test(url.pathname) ? REACTION_VIDEO_CACHE_NAME : EMOJI_CACHE_NAME;
    event.respondWith(
      caches.open(bucketCacheName).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const net = await fetch(request);
        if (net && net.status === 200) {
          cache.put(request, net.clone()).catch(() => {});
        }
        return net;
      })
    );
    return;
  }

  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/downloads/') ||
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('anilist.co') ||
    url.hostname.includes('jikan.moe') ||
    url.hostname.includes('youtube.com') ||
    url.hostname.includes('ytimg.com') ||
    url.hostname.includes('googlevideo.com')
  ) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && url.origin === self.location.origin) {
          const ct = (networkResponse.headers.get('content-type') || '').toLowerCase();
          const isAssetPath = /\.(png|jpg|jpeg|webp|svg|gif|mp3|css|js|json|wasm|woff2?)$/i.test(url.pathname);
          if (!(isAssetPath && ct.includes('text/html'))) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
          }
        }
        return networkResponse;
      })
      .catch(async () => {
        const exact = await caches.match(request);
        if (exact) return exact;
        const isAssetPath = /\.(png|jpg|jpeg|webp|svg|gif|mp3|css|js|json|wasm|woff2?)$/i.test(url.pathname);
        if (isAssetPath) {
          const byPath = await caches.match(request, { ignoreSearch: true });
          if (byPath) return byPath;
          return new Response('Offline asset unavailable', { status: 503 });
        }
        return caches.match('/index.html');
      })
  );
});
