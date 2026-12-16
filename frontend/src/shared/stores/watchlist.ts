import { apiClient } from "@/api/client";
import { create } from "zustand";
import { persist } from "zustand/middleware";

function syncWatchlistRemote(symbols: string[]) {
  void apiClient.PUT("/api/v1/watchlist/symbols", { body: { symbols } }).catch(() => undefined);
}

export type WatchlistGroup = "holding" | "buy_dip" | "watch";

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
  toggleSymbol: (symbol: string) => void;
  hasSymbol: (symbol: string) => boolean;
  setPlan: (symbol: string, plan: TradingPlan) => void;
  setGroup: (symbol: string, group: WatchlistGroup) => void;
  clearPlan: (symbol: string) => void;
  replaceAll: (symbols: string[], plans: Record<string, TradingPlan>) => void;
}

export const useWatchlistStore = create<WatchlistState>()(
  persist(
    (set, get) => ({
      symbols: ["NVDA", "MU", "AVGO", "TSM", "NBIS", "CRWV", "BE", "SPCX", "TWST"],
      plans: {
        NVDA: { group: "holding" },
        AVGO: { group: "holding" },
        TSM: { group: "holding" },
        NBIS: { group: "buy_dip" },
        CRWV: { group: "buy_dip" },
      },
      toggleSymbol: (symbol) => {
        const upper = symbol.toUpperCase();
        const cur = get().symbols;
        const next = cur.includes(upper) ? cur.filter((s) => s !== upper) : [...cur, upper];
        set({ symbols: next });
        syncWatchlistRemote(next);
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
        const clean = Array.from(
          new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)),
        );
        set({ symbols: clean, plans });
        syncWatchlistRemote(clean);
      },
    }),
    { name: "carlin-dash-watchlist" },
  ),
);
