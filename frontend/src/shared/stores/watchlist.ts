import { create } from "zustand";
import { persist } from "zustand/middleware";

interface WatchlistState {
  symbols: string[];
  toggleSymbol: (symbol: string) => void;
  hasSymbol: (symbol: string) => boolean;
}

export const useWatchlistStore = create<WatchlistState>()(
  persist(
    (set, get) => ({
      symbols: ["NVDA", "AVGO", "TSM", "NBIS", "CRWV", "BE", "SPCX", "TWST"],
      toggleSymbol: (symbol) => {
        const upper = symbol.toUpperCase();
        set((state) => ({
          symbols: state.symbols.includes(upper)
            ? state.symbols.filter((s) => s !== upper)
            : [...state.symbols, upper],
        }));
      },
      hasSymbol: (symbol) => get().symbols.includes(symbol.toUpperCase()),
    }),
    { name: "carlin-dash-watchlist" },
  ),
);
