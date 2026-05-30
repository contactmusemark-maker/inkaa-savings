/**
 * ============================================================
 *  Inkaa My Savings — Service Worker  (sw.js)
 *  Place this file in the SAME directory as index.html
 * ============================================================
 *
 *  Features:
 *  ✅ Offline-first caching (cache-first for app shell)
 *  ✅ Push notification support
 *  ✅ Daily savings reminder via periodic background sync
 *     (falls back to notification scheduling via postMessage)
 *  ✅ Notification click → opens/focuses the app
 *  ✅ Badge / icon branding for notifications
 * ============================================================
 */

'use strict';

/* ── Cache configuration ── */
const CACHE_NAME      = 'inkaa-v1';
const RUNTIME_CACHE   = 'inkaa-runtime-v1';

/** Files that form the app shell (adjust paths to match your setup) */
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './inkaa-icon.svg',
  'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@300;400;500;600;700&display=swap',
  'https://unpkg.com/lucide@0.383.0/dist/umd/lucide.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'
];

/* ── Notification defaults ── */
const NOTIF_ICON  = './inkaa-icon.svg';
const NOTIF_BADGE = './icons/icon-96.png';   // small monochrome badge icon

/* ── Reminder schedule (used by client-side fallback) ── */
const REMINDER_HOUR   = 20;   // 8 PM
const REMINDER_MINUTE = 0;

/* ================================================================
   INSTALL
   Pre-cache the app shell so the app works offline immediately.
   ================================================================ */
self.addEventListener('install', (event) => {
  console.log('[SW] Installing…');
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => {
        console.log('[SW] Pre-caching app shell');
        return cache.addAll(APP_SHELL).catch((err) => {
          // Some external resources may fail — don't block install
          console.warn('[SW] Some shell resources failed to cache:', err);
        });
      })
      .then(() => self.skipWaiting())
  );
});

/* ================================================================
   ACTIVATE
   Clean up old caches and claim all clients immediately.
   ================================================================ */
self.addEventListener('activate', (event) => {
  console.log('[SW] Activating…');
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== RUNTIME_CACHE)
            .map((k) => {
              console.log('[SW] Deleting old cache:', k);
              return caches.delete(k);
            })
        )
      )
      .then(() => self.clients.claim())
  );
});

/* ================================================================
   FETCH  (cache-first for shell, network-first for API calls)
   ================================================================ */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests and chrome-extension schemes
  if (request.method !== 'GET' || url.protocol.startsWith('chrome')) return;

  // Supabase API calls → always network; fall back to cache
  if (url.hostname.includes('supabase')) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Google Fonts / CDN → stale-while-revalidate
  if (url.hostname.includes('fonts.googleapis') ||
      url.hostname.includes('fonts.gstatic')   ||
      url.hostname.includes('unpkg.com')        ||
      url.hostname.includes('cdn.jsdelivr.net')) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  // App shell → cache-first
  event.respondWith(cacheFirst(request));
});

/* -- Helpers -- */
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // Offline and not in cache — return a minimal offline page if possible
    return caches.match('./index.html');
  }
}

async function networkFirst(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return cache.match(request);
  }
}

async function staleWhileRevalidate(request) {
  const cache    = await caches.open(RUNTIME_CACHE);
  const cached   = await cache.match(request);
  const fetchPr  = fetch(request).then((response) => {
    if (response.ok) cache.put(request, response.clone());
    return response;
  });
  return cached || fetchPr;
}

/* ================================================================
   PUSH NOTIFICATIONS
   The server sends a push payload like:
   {
     "title":   "Inkaa — Savings Reminder 💰",
     "body":    "You're ₹500 away from your next milestone!",
     "tag":     "savings-reminder",
     "url":     "/?action=goals"
   }
   ================================================================ */
self.addEventListener('push', (event) => {
  let data = {
    title: 'Inkaa My Savings',
    body:  'Check in on your savings today! 💰',
    tag:   'inkaa-push',
    url:   './'
  };

  if (event.data) {
    try {
      const payload = event.data.json();
      data = { ...data, ...payload };
    } catch {
      data.body = event.data.text();
    }
  }

  const options = buildNotifOptions(data.body, data.tag, data.url);
  event.waitUntil(self.registration.showNotification(data.title, options));
});

/* ================================================================
   PERIODIC BACKGROUND SYNC  (Chrome 80+ / Edge 80+)
   Registered from the client with tag 'daily-savings-reminder'.
   ================================================================ */
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'daily-savings-reminder') {
    event.waitUntil(showDailyReminder());
  }
});

async function showDailyReminder() {
  const title   = 'Inkaa — Daily Check-in 💰';
  const body    = "Don't forget to log your savings today and keep your streak alive!";
  const options = buildNotifOptions(body, 'daily-reminder', './');
  return self.registration.showNotification(title, options);
}

/* ================================================================
   NOTIFICATION CLICK
   → Focus existing tab or open a new one.
   ================================================================ */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = event.notification.data?.url || './';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        // Try to focus an existing Inkaa tab
        for (const client of clientList) {
          const clientUrl = new URL(client.url);
          const target    = new URL(targetUrl, self.location.origin);
          if (clientUrl.origin === target.origin && 'focus' in client) {
            client.navigate(targetUrl);
            return client.focus();
          }
        }
        // No existing tab — open a new one
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      })
  );
});

/* ================================================================
   NOTIFICATION CLOSE  (analytics hook if needed)
   ================================================================ */
self.addEventListener('notificationclose', (event) => {
  console.log('[SW] Notification closed:', event.notification.tag);
});

/* ================================================================
   MESSAGE CHANNEL
   The app page communicates with the SW via postMessage.
   Supported actions:
     { action: 'SCHEDULE_REMINDER', hour, minute, label }
     { action: 'CANCEL_REMINDER' }
     { action: 'SHOW_NOTIFICATION', title, body, tag, url }
     { action: 'SKIP_WAITING' }
   ================================================================ */
self.addEventListener('message', (event) => {
  const { data } = event;
  if (!data || !data.action) return;

  switch (data.action) {

    case 'SKIP_WAITING':
      self.skipWaiting();
      break;

    case 'SHOW_NOTIFICATION': {
      const { title = 'Inkaa My Savings', body = '', tag = 'inkaa', url = './' } = data;
      const opts = buildNotifOptions(body, tag, url);
      self.registration.showNotification(title, opts);
      break;
    }

    case 'SCHEDULE_REMINDER': {
      /**
       * The browser's Periodic Background Sync is the ideal solution,
       * but it requires HTTPS + user engagement scores.
       *
       * As a reliable fallback, the client page uses setTimeout/setInterval
       * and calls SHOW_NOTIFICATION via postMessage when the time arrives.
       * The SW just confirms receipt here.
       */
      const hour   = data.hour   ?? REMINDER_HOUR;
      const minute = data.minute ?? REMINDER_MINUTE;
      const label  = data.label  || 'Daily savings reminder';
      console.log(`[SW] Reminder acknowledged: "${label}" at ${hour}:${String(minute).padStart(2,'0')}`);
      event.source?.postMessage({ action: 'REMINDER_SCHEDULED', hour, minute, label });
      break;
    }

    case 'CANCEL_REMINDER':
      console.log('[SW] Reminder cancelled');
      event.source?.postMessage({ action: 'REMINDER_CANCELLED' });
      break;

    default:
      console.warn('[SW] Unknown message action:', data.action);
  }
});

/* ================================================================
   HELPER — build notification options object
   ================================================================ */
function buildNotifOptions(body, tag, url) {
  return {
    body,
    tag,
    icon:             NOTIF_ICON,
    badge:            NOTIF_BADGE,
    vibrate:          [200, 100, 200],
    requireInteraction: false,
    silent:           false,
    timestamp:        Date.now(),
    data:             { url },
    actions: [
      { action: 'open',    title: 'Open Inkaa' },
      { action: 'dismiss', title: 'Dismiss'    }
    ]
  };
}
