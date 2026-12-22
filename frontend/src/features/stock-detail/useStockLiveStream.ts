import type { IntradayInterval, StockBar } from "@/features/stock-detail/api";
import { useEffect, useState } from "react";

export interface SessionQuoteBlock {
  price: number;
  high: number | null;
  low: number | null;
  volume: number | null;
  data_time_ms: number | null;
}

export interface LiveStreamQuote {
  price: number;
  prev_close: number | null;
  change_pct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  pre_price: number | null;
  post_price: number | null;
  overnight_price: number | null;
  pre_market: SessionQuoteBlock | null;
  after_market: SessionQuoteBlock | null;
  overnight: SessionQuoteBlock | null;
  ts: number;
}

export interface OrderBookLevel {
  price: number;
  volume: number;
  orders: number;
}

export interface LiveOrderBook {
  asks: OrderBookLevel[];
  bids: OrderBookLevel[];
  ts: number;
}

export interface LiveTrade {
  id: string;
  ts: number;
  price: number;
  volume: number;
  turnover: number;
  side: "buy" | "sell" | "neutral";
  is_block: boolean;
}

export interface StockLiveStreamState {
  connected: boolean;
  provider: string | null;
  quote: LiveStreamQuote | null;
  bars: StockBar[];
  orderbook: LiveOrderBook | null;
  trades: LiveTrade[];
  lastMessageAt: number;
}

const INITIAL_STATE: StockLiveStreamState = {
  connected: false,
  provider: null,
  quote: null,
  bars: [],
  orderbook: null,
  trades: [],
  lastMessageAt: 0,
};

/**
 * Subscribe to the backend Moomoo WebSocket relay for real-time quotes &
 * incremental 1m / 5m K-line bars. Gracefully degrades to HTTP polling if the
 * backend has no Moomoo credentials configured or the socket disconnects.
 */
export function useStockLiveStream(
  symbol: string,
  interval: IntradayInterval,
  enabled = true,
): StockLiveStreamState {
  const upper = symbol.trim().toUpperCase();
  const [state, setState] = useState<StockLiveStreamState>(INITIAL_STATE);

  useEffect(() => {
    setState(INITIAL_STATE);
    if (!enabled || !upper) return;

    let closedByCleanup = false;
    let unconfigured = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let retryMs = 2_000;

    const connect = () => {
      if (closedByCleanup || unconfigured) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${proto}//${window.location.host}/api/v1/ws/stocks/${encodeURIComponent(upper)}?interval=${interval}`;

      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }

      ws.onopen = () => {
        retryMs = 2_000;
        pingTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send("ping");
          }
        }, 25_000);
      };

      ws.onmessage = (ev) => {
        if (ev.data === "pong") return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const now = Date.now();
        if (msg.type === "status") {
          if (msg.reason === "unconfigured") {
            unconfigured = true;
          }
          setState((prev) => ({
            ...prev,
            connected: Boolean(msg.connected),
            provider: typeof msg.provider === "string" ? msg.provider : prev.provider,
          }));
        } else if (msg.type === "quote" && typeof msg.price === "number") {
          const parseBlock = (raw: unknown): SessionQuoteBlock | null => {
            if (!raw || typeof raw !== "object") return null;
            const r = raw as Record<string, unknown>;
            if (typeof r.price !== "number" || r.price <= 0) return null;
            return {
              price: r.price,
              high: typeof r.high === "number" ? r.high : null,
              low: typeof r.low === "number" ? r.low : null,
              volume: typeof r.volume === "number" ? r.volume : null,
              data_time_ms: typeof r.data_time_ms === "number" ? r.data_time_ms : null,
            };
          };
          const preBlock = parseBlock(msg.pre_market);
          const postBlock = parseBlock(msg.after_market);
          const overnightBlock = parseBlock(msg.overnight);
          const q: LiveStreamQuote = {
            price: msg.price,
            prev_close: typeof msg.prev_close === "number" ? msg.prev_close : null,
            change_pct: typeof msg.change_pct === "number" ? msg.change_pct : null,
            open: typeof msg.open === "number" ? msg.open : null,
            high: typeof msg.high === "number" ? msg.high : null,
            low: typeof msg.low === "number" ? msg.low : null,
            volume: typeof msg.volume === "number" ? msg.volume : null,
            pre_price: preBlock?.price ?? (typeof msg.pre_price === "number" ? msg.pre_price : null),
            post_price: postBlock?.price ?? (typeof msg.post_price === "number" ? msg.post_price : null),
            overnight_price:
              overnightBlock?.price ??
              (typeof msg.overnight_price === "number" ? msg.overnight_price : null),
            pre_market: preBlock,
            after_market: postBlock,
            overnight: overnightBlock,
            ts: typeof msg.ts === "number" ? msg.ts : now,
          };
          setState((prev) => ({
            ...prev,
            connected: true,
            quote: q,
            lastMessageAt: now,
          }));
        } else if (msg.type === "kline" && msg.interval === interval && msg.bar && typeof msg.bar === "object") {
          const bar = msg.bar as StockBar;
          if (!bar.t) return;
          setState((prev) => {
            const idx = prev.bars.findIndex((b) => b.t === bar.t);
            const nextBars =
              idx >= 0
                ? [...prev.bars.slice(0, idx), bar, ...prev.bars.slice(idx + 1)]
                : [...prev.bars, bar].sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
            return {
              ...prev,
              connected: true,
              bars: nextBars.slice(-60),
              lastMessageAt: now,
            };
          });
        } else if (msg.type === "orderbook") {
          const asks = Array.isArray(msg.asks) ? (msg.asks as OrderBookLevel[]) : [];
          const bids = Array.isArray(msg.bids) ? (msg.bids as OrderBookLevel[]) : [];
          setState((prev) => ({
            ...prev,
            connected: true,
            orderbook: { asks, bids, ts: typeof msg.ts === "number" ? msg.ts : now },
            lastMessageAt: now,
          }));
        } else if (msg.type === "ticker" && Array.isArray(msg.trades)) {
          const incoming = msg.trades as LiveTrade[];
          if (!incoming.length) return;
          setState((prev) => {
            const seen = new Set(prev.trades.map((t) => t.id));
            const fresh = incoming.filter((t) => !seen.has(t.id));
            if (!fresh.length) return prev;
            // Newest first, keep latest 80 trades in memory
            const merged = [...fresh.reverse(), ...prev.trades].slice(0, 80);
            return {
              ...prev,
              connected: true,
              trades: merged,
              lastMessageAt: now,
            };
          });
        }
      };

      ws.onclose = () => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        setState((prev) => (prev.connected ? { ...prev, connected: false } : prev));
        if (!closedByCleanup && !unconfigured) {
          reconnectTimer = window.setTimeout(() => {
            retryMs = Math.min(retryMs * 2, 15_000);
            connect();
          }, retryMs);
        }
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [upper, interval, enabled]);

  return state;
}
