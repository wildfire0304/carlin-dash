/**
 * PWA service-worker lifecycle.
 *
 * Registration only happens in production builds — Vite's dev server must
 * never be shadowed by a cached shell. The worker itself is intentionally
 * dumb (app-shell cache only); update prompts live here so the UI can show a
 * non-intrusive "new version ready" toast instead of reloading mid-session.
 */
type UpdateListener = (ready: boolean) => void;

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

let waitingWorker: ServiceWorker | null = null;
let reloading = false;
let started = false;
const listeners = new Set<UpdateListener>();

function emit(): void {
  for (const listener of listeners) {
    listener(waitingWorker !== null);
  }
}

/** Subscribe to "a new service worker is waiting" state. Returns an unsubscribe fn. */
export function subscribePwaUpdate(listener: UpdateListener): () => void {
  listeners.add(listener);
  listener(waitingWorker !== null);
  return () => {
    listeners.delete(listener);
  };
}

/** Tell the waiting worker to take over; the page reloads once it is in control. */
export function applyPwaUpdate(): void {
  if (!waitingWorker) {
    return;
  }
  reloading = true;
  waitingWorker.postMessage({ type: "SKIP_WAITING" });
}

/** Register the service worker once, after the first paint has settled. */
export function registerPwa(): void {
  if (started) {
    return;
  }
  if (!import.meta.env.PROD || typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  started = true;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!reloading) {
      return;
    }
    reloading = false;
    window.location.reload();
  });

  const trackUpdates = (registration: ServiceWorkerRegistration) => {
    const flagWaiting = () => {
      // Without an existing controller this is the very first install, not an update.
      if (!registration.waiting || !navigator.serviceWorker.controller) {
        return;
      }
      waitingWorker = registration.waiting;
      emit();
    };

    flagWaiting();

    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      if (!installing) {
        return;
      }
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed") {
          flagWaiting();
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
