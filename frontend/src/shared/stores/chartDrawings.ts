import { create } from "zustand";
import { persist } from "zustand/middleware";

export type DrawingScope = "daily" | "intraday";

export interface DrawingAnchor {
  t: string;
  price: number;
}

export type ChartDrawing =
  | {
      id: string;
      kind: "hline";
      price: number;
    }
  | {
      id: string;
      kind: "arrow";
      scope: DrawingScope;
      t: string;
      price: number;
      dir: "up" | "down";
    }
  | {
      id: string;
      kind: "trendline" | "measure";
      scope: DrawingScope;
      p1: DrawingAnchor;
      p2: DrawingAnchor;
    };

interface ChartDrawingsState {
  bySymbol: Record<string, ChartDrawing[]>;
  hiddenMAs: string[];
  toggleMA: (label: string) => void;
  addDrawing: (symbol: string, drawing: ChartDrawing) => void;
  removeDrawing: (symbol: string, id: string) => void;
  clearDrawings: (symbol: string) => void;
  replaceAll: (bySymbol: Record<string, ChartDrawing[]>, hiddenMAs: string[]) => void;
}

function norm(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export const useChartDrawingsStore = create<ChartDrawingsState>()(
  persist(
    (set) => ({
      bySymbol: {},
      hiddenMAs: [],
      toggleMA: (label) =>
        set((state) => {
          const cur = state.hiddenMAs ?? [];
          return {
            hiddenMAs: cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label],
          };
        }),
      addDrawing: (symbol, drawing) =>
        set((state) => {
          const key = norm(symbol);
          const prev = state.bySymbol[key] ?? [];
          return {
            bySymbol: {
              ...state.bySymbol,
              [key]: [...prev, drawing],
            },
          };
        }),
      removeDrawing: (symbol, id) =>
        set((state) => {
          const key = norm(symbol);
          const prev = state.bySymbol[key] ?? [];
          const next = prev.filter((d) => d.id !== id);
          if (next.length === 0) {
            const copy = { ...state.bySymbol };
            delete copy[key];
            return { bySymbol: copy };
          }
          return {
            bySymbol: {
              ...state.bySymbol,
              [key]: next,
            },
          };
        }),
      clearDrawings: (symbol) =>
        set((state) => {
          const key = norm(symbol);
          if (!(key in state.bySymbol)) return state;
          const copy = { ...state.bySymbol };
          delete copy[key];
          return { bySymbol: copy };
        }),
      replaceAll: (bySymbol, hiddenMAs) => set({ bySymbol, hiddenMAs }),
    }),
    { name: "carlin-dash-chart-drawings-v1" },
  ),
);
