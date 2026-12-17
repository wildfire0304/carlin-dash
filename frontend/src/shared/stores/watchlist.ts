import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { create } from "zustand";
import { persist } from "zustand/middleware";

type WatchlistPlanDTO = components["schemas"]["WatchlistPlanDTO"];
type WatchlistPlanInput = components["schemas"]["WatchlistPlanInput"];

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

function cleanTradingPlan(plan: TradingPlan | undefined): TradingPlan {
  const cleaned: TradingPlan = {};
  if (!plan) return cleaned;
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
  return cleaned;
}

function isEmptyPlan(plan: TradingPlan): boolean {
  return !plan.group && plan.targetBuy === undefined && plan.stopLoss === undefined && !plan.note;
}

function planToInput(plan: TradingPlan): WatchlistPlanInput {
  const input: WatchlistPlanInput = {};
  if (plan.group) input.group = plan.group;
  if (plan.targetBuy !== undefined) input.target_buy = plan.targetBuy;
  if (plan.stopLoss !== undefined) input.stop_loss = plan.stopLoss;
  if (plan.note) input.note = plan.note;
  return input;
}

function plansToApi(plans: Record<string, TradingPlan>): Record<string, WatchlistPlanInput> {
  const out: Record<string, WatchlistPlanInput> = {};
  for (const [rawSymbol, rawPlan] of Object.entries(plans ?? {})) {
    const symbol = rawSymbol.trim().toUpperCase();
    const plan = cleanTradingPlan(rawPlan);
    if (!symbol || isEmptyPlan(plan)) continue;
    out[symbol] = planToInput(plan);
  }
  return out;
}

function plansFromApi(
  raw: Record<string, WatchlistPlanDTO> | undefined,
): Record<string, TradingPlan> {
  const out: Record<string, TradingPlan> = {};
  for (const [rawSymbol, dto] of Object.entries(raw ?? {})) {
    const symbol = rawSymbol.trim().toUpperCase();
    if (!symbol || !dto) continue;
    const plan: TradingPlan = {};
    if (dto.group === "holding" || dto.group === "buy_dip") {
      plan.group = dto.group;
    }
    if (
      typeof dto.target_buy === "number" &&
      Number.isFinite(dto.target_buy) &&
      dto.target_buy > 0
    ) {
      plan.targetBuy = dto.target_buy;
    }
    if (typeof dto.stop_loss === "number" && Number.isFinite(dto.stop_loss) && dto.stop_loss > 0) {
      plan.stopLoss = dto.stop_loss;
    }
    if (dto.note?.trim()) {
      plan.note = dto.note.trim();
    }
    if (!isEmptyPlan(plan)) out[symbol] = plan;
  }
  return out;
}

// --- Cloud sync engine (module-level, outside React render) ---
// Local storage stays the instant-paint cache, but every mutation (tickers AND
// trading plans) is mirrored to `user_watchlists` in MongoDB for the signed-in
// user. Failed pushes retry with exponential backoff instead of being dropped.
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
      const state = useWatchlistStore.getState();
      const revision = localRevision;
      const payload = { symbols: state.symbols, plans: plansToApi(state.plans) };
      useWatchlistStore.setState({ syncStatus: "syncing" });
      let ok = false;
      try {
        const { error } = await apiClient.PUT("/api/v1/watchlist/symbols", {
          body: payload,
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
      if (dirty || localRevision !== revision) {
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
 * Called once the user is authenticated. Adopts the cloud watchlist + plans
 * when the account already has a synced snapshot; otherwise seeds MongoDB with
 * the local state so defaults and any pre-login edits are persisted too.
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
    const remoteSymbols = normalizeSymbols(data.symbols ?? []);
    const remotePlans = plansFromApi(data.plans);
    const hasPlansSnapshot = data.plans_synced === true;
    const hasRemoteState = remoteSymbols.length > 0 || Object.keys(remotePlans).length > 0;
    const local = useWatchlistStore.getState();

    if (hasRemoteState) {
      dirty = false;
      clearRetryTimer();
      if (hasPlansSnapshot) {
        useWatchlistStore.setState({
          symbols: remoteSymbols,
          plans: remotePlans,
          syncStatus: "synced",
          lastSyncedAt: Date.now(),
        });
      } else {
        // Legacy cloud rows written before plans were mirrored: adopt the cloud
        // tickers, keep local plans, and push so the snapshot becomes complete.
        useWatchlistStore.setState({ symbols: remoteSymbols, syncStatus: "syncing" });
        await flushSync();
      }
    } else if (local.symbols.length > 0 || Object.keys(local.plans ?? {}).length > 0) {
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
        const cleaned = cleanTradingPlan(plan);
        localRevision += 1;
        set((state) => {
          const next = { ...(state.plans ?? {}) };
          if (isEmptyPlan(cleaned)) {
            delete next[upper];
          } else {
            next[upper] = cleaned;
          }
          return { plans: next };
        });
        requestWatchlistSync();
      },
      setGroup: (symbol, group) => {
        const upper = symbol.toUpperCase();
        const current = get().plans?.[upper] ?? {};
        get().setPlan(upper, { ...current, group });
      },
      clearPlan: (symbol) => {
        const upper = symbol.toUpperCase();
        localRevision += 1;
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
        requestWatchlistSync();
      },
      replaceAll: (symbols, plans) => {
        const clean = normalizeSymbols(symbols);
        const cleanPlans: Record<string, TradingPlan> = {};
        for (const [rawSymbol, rawPlan] of Object.entries(plans ?? {})) {
          const plan = cleanTradingPlan(rawPlan);
          if (rawSymbol.trim() && !isEmptyPlan(plan)) {
            cleanPlans[rawSymbol.trim().toUpperCase()] = plan;
          }
        }
        localRevision += 1;
        set({ symbols: clean, plans: cleanPlans });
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
