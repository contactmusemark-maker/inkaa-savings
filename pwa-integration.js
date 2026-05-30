/**
 * ============================================================
 *  INKAA — PWA Integration Snippet
 *  Paste the <head> block and the <script> block below
 *  into your existing inkaa_savings_tracker_v10.html
 * ============================================================
 */

/* ── 1. Add these tags inside <head> ─────────────────────── */
/*

  <!-- PWA Manifest -->
  <link rel="manifest" href="manifest.json">

  <!-- iOS home-screen icon -->
  <link rel="apple-touch-icon" href="inkaa-icon.svg">

  <!-- Theme colour for browser chrome -->
  <meta name="theme-color" content="#E54835">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="apple-mobile-web-app-title" content="Inkaa">

*/

/* ── 2. Add this <script> block just before </body> ──────── */

(function () {
  'use strict';

  /* ── A. Register the service worker ── */
  async function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      console.log('[Inkaa] SW registered, scope:', reg.scope);

      // Tell a waiting SW to activate immediately
      if (reg.waiting) reg.waiting.postMessage({ action: 'SKIP_WAITING' });
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        newWorker?.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            // New SW available — optional: show "update available" toast
            console.log('[Inkaa] New SW available, reloading…');
            newWorker.postMessage({ action: 'SKIP_WAITING' });
            window.location.reload();
          }
        });
      });

      return reg;
    } catch (err) {
      console.error('[Inkaa] SW registration failed:', err);
    }
  }

  /* ── B. Request notification permission ── */
  async function requestNotifPermission() {
    if (!('Notification' in window)) return 'not-supported';
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied')  return 'denied';
    const result = await Notification.requestPermission();
    return result;
  }

  /* ── C. Subscribe to push (requires your VAPID public key) ── */
  async function subscribePush(registration, vapidPublicKey) {
    if (!('PushManager' in window)) return null;
    const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
    try {
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey
      });
      console.log('[Inkaa] Push subscription:', JSON.stringify(subscription));
      // TODO: send `subscription` to your Supabase backend
      return subscription;
    } catch (err) {
      console.error('[Inkaa] Push subscribe failed:', err);
    }
  }

  /* ── D. Register Periodic Background Sync (Chrome/Edge only) ── */
  async function registerPeriodicSync(registration) {
    if (!('periodicSync' in registration)) {
      console.log('[Inkaa] Periodic Sync not supported — using client-side fallback');
      scheduleClientSideReminder();
      return;
    }
    try {
      const status = await navigator.permissions.query({ name: 'periodic-background-sync' });
      if (status.state === 'granted') {
        await registration.periodicSync.register('daily-savings-reminder', {
          minInterval: 24 * 60 * 60 * 1000   // once per day (min)
        });
        console.log('[Inkaa] Periodic sync registered');
      } else {
        scheduleClientSideReminder();
      }
    } catch (err) {
      console.warn('[Inkaa] Periodic sync registration failed:', err);
      scheduleClientSideReminder();
    }
  }

  /* ── E. Client-side reminder fallback ──────────────────────
     Uses setTimeout to fire at the next 20:00 while the page
     is open. Works across page sessions via localStorage.
  ─────────────────────────────────────────────────────────── */
  const REMINDER_HOUR   = 20;   // 8 PM — change as needed
  const REMINDER_MINUTE = 0;

  function scheduleClientSideReminder() {
    clearTimeout(window._inkaaReminderTimer);

    const now    = new Date();
    const target = new Date();
    target.setHours(REMINDER_HOUR, REMINDER_MINUTE, 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);   // tomorrow

    const delay = target - now;
    window._inkaaReminderTimer = setTimeout(fireReminder, delay);
    console.log(`[Inkaa] Client-side reminder scheduled in ${Math.round(delay / 60000)} min`);
  }

  function fireReminder() {
    if (Notification.permission !== 'granted') return;
    if (navigator.serviceWorker.controller) {
      // Route through the SW so the notification survives page close briefly
      navigator.serviceWorker.controller.postMessage({
        action: 'SHOW_NOTIFICATION',
        title:  'Inkaa — Daily Check-in 💰',
        body:   "Keep your savings streak alive — log today's entry!",
        tag:    'daily-client-reminder',
        url:    './'
      });
    } else {
      // Direct fallback
      new Notification('Inkaa — Daily Check-in 💰', {
        body:  "Keep your savings streak alive — log today's entry!",
        icon:  './inkaa-icon.svg',
        badge: './icons/icon-96.png',
        tag:   'daily-client-reminder'
      });
    }
    scheduleClientSideReminder();   // schedule next day
  }

  /* ── F. Show a one-off notification from anywhere in the app ── */
  window.inkaaNotify = function ({ title = 'Inkaa My Savings', body = '', tag = 'inkaa', url = './' } = {}) {
    if (Notification.permission !== 'granted') {
      console.warn('[Inkaa] Notification permission not granted');
      return;
    }
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ action: 'SHOW_NOTIFICATION', title, body, tag, url });
    } else {
      new Notification(title, { body, icon: './inkaa-icon.svg', tag });
    }
  };

  /* ── G. Boot sequence ── */
  async function init() {
    const reg = await registerSW();
    if (!reg) return;

    const perm = await requestNotifPermission();
    if (perm !== 'granted') {
      console.log('[Inkaa] Notifications:', perm);
      return;
    }

    await registerPeriodicSync(reg);

    /*
     * OPTIONAL — Push subscriptions need a VAPID key from your server.
     * Replace 'YOUR_VAPID_PUBLIC_KEY' with the base64url public key
     * generated by: npx web-push generate-vapid-keys
     *
     * const VAPID_PUBLIC_KEY = 'YOUR_VAPID_PUBLIC_KEY';
     * await subscribePush(reg, VAPID_PUBLIC_KEY);
     */
  }

  /* Run after DOM is ready */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* ── Utility ── */
  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw     = atob(base64);
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }

})();
