import { apiClient } from "@/api/client";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type WatchlistGroup = "holding" | "buy_dip" | "watch";
export type WatchlistSyncStatus = "idle" | "syncing" | "synced" | "error";

export const WATCHLIST_GROUPS: readonly { key: WatchlistGroup; label: string }[] = [
  { key: "holding", label: "核心持仓" },
  { key: "buy_dip", label: "准备抄底" },
  { key: "watch", label: "观察中" },
] as const;

export interface TradingPlan {
  group?: WatchlistGroup;
  targetBuy?: number;
  stopLoss?: number;
  note?: string;
}

interface WatchlistState {
  symbols: string[];
  plans: Record<string, TradingPlan>;
  syncStatus: WatchlistSyncStatus;
  lastSyncedAt: number | null;
  toggleSymbol: (symbol: string) => void;
  hasSymbol: (symbol: string) => boolean;
  setPlan: (symbol: string, plan: TradingPlan) => void;
  setGroup: (symbol: string, group: WatchlistGroup) => void;
  clearPlan: (symbol: string) => void;
  replaceAll: (symbols: string[], plans: Record<string, TradingPlan>) => void;
  retrySync: () => void;
}

const DEFAULT_SYMBOLS = ["NVDA", "MU", "AVGO", "TSM", "NBIS", "CRWV", "BE", "SPCX", "TWST"];
const DEFAULT_PLANS: Record<string, TradingPlan> = {
  NVDA: { group: "holding" },
  AVGO: { group: "holding" },
  TSM: { group: "holding" },
  NBIS: { group: "buy_dip" },
  CRWV: { group: "buy_dip" },
};

const RETRY_BASE_MS = 1500;
const RETRY_MAX_MS = 30_000;

function normalizeSymbols(symbols: string[]): string[] {
  return Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
}

// --- Cloud sync engine (module-level, outside React render) ---
// Local storage stays the instant-paint cache, but every mutation is mirrored to
// `user_watchlists` in MongoDB for the signed-in user. Failed pushes retry with
// exponential backoff instead of being silently dropped.
let localRevision = 0;
let dirty = false;
let syncing = false;
let retryAttempt = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let onlineListenerBound = false;

function clearRetryTimer(): void {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry(): void {
  if (retryTimer !== null || typeof window === "undefined") return;
  const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, retryAttempt - 1));
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushSync();
  }, delay);
}

function bindOnlineListener(): void {
  if (onlineListenerBound || typeof window === "undefined") return;
  onlineListenerBound = true;
  window.addEventListener("online", () => {
    if (useWatchlistStore.getState().syncStatus === "error") {
      void flushSync();
    }
  });
}

async function flushSync(): Promise<void> {
  bindOnlineListener();
  if (syncing) {
    dirty = true;
    return;
  }
  syncing = true;
  try {
    while (true) {
      dirty = false;
      clearRetryTimer();
      const symbols = useWatchlistStore.getState().symbols;
      useWatchlistStore.setState({ syncStatus: "syncing" });
      let ok = false;
      try {
        const { error } = await apiClient.PUT("/api/v1/watchlist/symbols", {
          body: { symbols },
        });
        ok = !error;
      } catch {
        ok = false;
      }
      if (!ok) {
        retryAttempt += 1;
        useWatchlistStore.setState({ syncStatus: "error" });
        scheduleRetry();
        return;
      }
      retryAttempt = 0;
      const latest = useWatchlistStore.getState().symbols;
      if (dirty || latest.join(",") !== symbols.join(",")) {
        dirty = true;
        continue;
      }
      useWatchlistStore.setState({ syncStatus: "synced", lastSyncedAt: Date.now() });
      return;
    }
  } finally {
    syncing = false;
  }
}

export function requestWatchlistSync(): void {
  void flushSync();
}

/**
 * Called once the user is authenticated. Adopts the cloud watchlist when the
 * account already has one; otherwise seeds MongoDB with the local list so the
 * default tickers and any pre-login edits are persisted too.
 */
export async function hydrateWatchlistFromRemote(): Promise<void> {
  const revisionAtStart = localRevision;
  try {
    const { data, error } = await apiClient.GET("/api/v1/auth/watchlist");
    if (error || !data) return;
    if (revisionAtStart !== localRevision) {
      // The user edited the list while we were fetching: local edits win.
      await flushSync();
      return;
    }
    const remote = normalizeSymbols(data.symbols);
    const local = useWatchlistStore.getState().symbols;
    if (remote.length > 0) {
      dirty = false;
      clearRetryTimer();
      useWatchlistStore.setState({
        symbols: remote,
        syncStatus: "synced",
        lastSyncedAt: Date.now(),
      });
    } else if (local.length > 0) {
      await flushSync();
    } else {
      useWatchlistStore.setState({ syncStatus: "synced", lastSyncedAt: Date.now() });
    }
  } catch {
    // Offline or transient failure: keep serving the local cache; next edit retries.
  }
}

export const useWatchlistStore = create<WatchlistState>()(
  persist(
    (set, get) => ({
      symbols: DEFAULT_SYMBOLS,
      plans: DEFAULT_PLANS,
      syncStatus: "idle",
      lastSyncedAt: null,
      toggleSymbol: (symbol) => {
        const upper = symbol.toUpperCase();
        const cur = get().symbols;
        const next = cur.includes(upper) ? cur.filter((s) => s !== upper) : [...cur, upper];
        localRevision += 1;
        set({ symbols: next });
        requestWatchlistSync();
      },
      hasSymbol: (symbol) => get().symbols.includes(symbol.toUpperCase()),
      setPlan: (symbol, plan) => {
        const upper = symbol.toUpperCase();
        const cleaned: TradingPlan = {};
        if (plan.group && plan.group !== "watch") {
          cleaned.group = plan.group;
        }
        if (plan.targetBuy !== undefined && Number.isFinite(plan.targetBuy) && plan.targetBuy > 0) {
          cleaned.targetBuy = plan.targetBuy;
        }
        if (plan.stopLoss !== undefined && Number.isFinite(plan.stopLoss) && plan.stopLoss > 0) {
          cleaned.stopLoss = plan.stopLoss;
        }
        if (plan.note?.trim()) {
          cleaned.note = plan.note.trim();
        }
        set((state) => {
          const next = { ...(state.plans ?? {}) };
          if (
            !cleaned.group &&
            cleaned.targetBuy === undefined &&
            cleaned.stopLoss === undefined &&
            !cleaned.note
          ) {
            delete next[upper];
          } else {
            next[upper] = cleaned;
          }
          return { plans: next };
        });
      },
      setGroup: (symbol, group) => {
        const upper = symbol.toUpperCase();
        const current = get().plans?.[upper] ?? {};
        get().setPlan(upper, { ...current, group });
      },
      clearPlan: (symbol) => {
        const upper = symbol.toUpperCase();
        set((state) => {
          const next = { ...(state.plans ?? {}) };
          const existing = next[upper];
          if (existing?.group && existing.group !== "watch") {
            next[upper] = { group: existing.group };
          } else {
            delete next[upper];
          }
          return { plans: next };
        });
      },
      replaceAll: (symbols, plans) => {
        const clean = normalizeSymbols(symbols);
        localRevision += 1;
        set({ symbols: clean, plans });
        requestWatchlistSync();
      },
      retrySync: () => {
        retryAttempt = 0;
        clearRetryTimer();
        requestWatchlistSync();
      },
    }),
    {
      name: "carlin-dash-watchlist",
      partialize: (state) => ({ symbols: state.symbols, plans: state.plans }),
    },
  ),
);
