/**
 * PWA service-worker lifecycle.
 *
 * Registration only happens in production builds — Vite's dev server must
 * never be shadowed by a cached shell. The worker itself is intentionally
 * dumb (app-shell cache only). Updates are applied silently: a newly installed
 * worker is told to take over immediately (no UI prompt, no mid-session reload),
 * and the fresh shell is picked up on the next launch / navigation.
 */
const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

let started = false;

/** Register the service worker once, after the first paint has settled. */
export function registerPwa(): void {
  if (started) {
    return;
  }
  if (!import.meta.env.PROD || typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  started = true;

  const trackUpdates = (registration: ServiceWorkerRegistration) => {
    const activateWaiting = () => {
      // Without an existing controller this is the very first install, not an update.
      if (!registration.waiting || !navigator.serviceWorker.controller) {
        return;
      }
      // Silently let the new worker take over; the current tab keeps running
      // the old bundle and the next launch/navigation serves the new shell.
      registration.waiting.postMessage({ type: "SKIP_WAITING" });
    };

    activateWaiting();

    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      if (!installing) {
        return;
      }
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed") {
          activateWaiting();
        }
      });
    });
  };

  const register = async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      trackUpdates(registration);

      // Installed PWAs can stay open for days; look for a new deploy when
      // the app returns to the foreground (throttled).
      let lastCheck = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") {
          return;
        }
        if (Date.now() - lastCheck < UPDATE_CHECK_INTERVAL_MS) {
          return;
        }
        lastCheck = Date.now();
        registration.update().catch(() => {});
      });
    } catch (error) {
      console.warn("[pwa] service worker registration failed", error);
    }
  };

  if (document.readyState === "complete") {
    void register();
  } else {
    window.addEventListener("load", () => void register(), { once: true });
  }
}
