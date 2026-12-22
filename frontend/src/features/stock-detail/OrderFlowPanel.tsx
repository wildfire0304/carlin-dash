import type { LiveOrderBook, LiveTrade } from "@/features/stock-detail/useStockLiveStream";
import { formatPrice } from "@/shared/lib/format";
import { Activity, ChevronDown, ChevronUp, Layers } from "lucide-react";
import { useMemo, useState } from "react";

interface OrderFlowPanelProps {
  orderbook: LiveOrderBook | null;
  trades: LiveTrade[];
  wsConnected: boolean;
}

function fmtVol(v: number): string {
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}

function fmtTurnover(v: number): string {
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${Math.round(v)}`;
}

function fmtTime(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function OrderFlowPanel({ orderbook, trades, wsConnected }: OrderFlowPanelProps) {
  const [tab, setTab] = useState<"book" | "tape">("book");
  const [depth, setDepth] = useState<5 | 10>(5);
  const [blocksOnly, setBlocksOnly] = useState(false);

  const blockCount = useMemo(() => trades.filter((t) => t.is_block).length, [trades]);
  const visibleTrades = useMemo(
    () => (blocksOnly ? trades.filter((t) => t.is_block) : trades).slice(0, 24),
    [trades, blocksOnly],
  );

  const tapeFlow = useMemo(() => {
    let buy = 0;
    let sell = 0;
    for (const t of trades) {
      if (t.side === "buy") buy += t.turnover;
      else if (t.side === "sell") sell += t.turnover;
    }
    const total = buy + sell;
    return {
      buy,
      sell,
      net: buy - sell,
      buyPct: total > 0 ? Math.round((buy / total) * 100) : 50,
    };
  }, [trades]);

  const asks = useMemo(() => (orderbook?.asks ?? []).slice(0, depth).reverse(), [orderbook?.asks, depth]);
  const bids = useMemo(() => (orderbook?.bids ?? []).slice(0, depth), [orderbook?.bids, depth]);

  const { maxVol, bidTotal, askTotal, bidRatio } = useMemo(() => {
    const aSum = asks.reduce((acc, l) => acc + l.volume, 0);
    const bSum = bids.reduce((acc, l) => acc + l.volume, 0);
    const mVol = Math.max(1, ...asks.map((l) => l.volume), ...bids.map((l) => l.volume));
    const tot = aSum + bSum;
    return {
      maxVol: mVol,
      bidTotal: bSum,
      askTotal: aSum,
      bidRatio: tot > 0 ? Math.round((bSum / tot) * 100) : 50,
    };
  }, [asks, bids]);

  if (!wsConnected && !orderbook && trades.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2.5">
      {/* Header tabs */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-[var(--radius-control)] bg-[var(--bg-elevated)] p-0.5 border border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setTab("book")}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-pill)] text-[11px] font-medium transition-colors cursor-pointer ${
              tab === "book"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
            }`}
          >
            <Layers className="w-3 h-3" />
            <span>LV2 盘口</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("tape")}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-pill)] text-[11px] font-medium transition-colors cursor-pointer ${
              tab === "tape"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
            }`}
          >
            <Activity className="w-3 h-3" />
            <span>逐笔大单</span>
            {blockCount > 0 && (
              <span className="px-1 rounded bg-[var(--accent-warn-soft)] text-[var(--accent-warn)] text-[9px] font-num">
                {blockCount}
              </span>
            )}
          </button>
        </div>

        {tab === "book" ? (
          <button
            type="button"
            onClick={() => setDepth((d) => (d === 5 ? 10 : 5))}
            className="inline-flex items-center gap-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span>{depth} 档</span>
            {depth === 5 ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setBlocksOnly((v) => !v)}
            className={`px-1.5 py-0.5 rounded-[var(--radius-pill)] border text-[10px] transition-colors cursor-pointer ${
              blocksOnly
                ? "bg-[var(--accent-warn-soft)] text-[var(--accent-warn)] border-[var(--accent-warn-border)] font-medium"
                : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {blocksOnly ? "仅大单 ≥$50K" : "筛选大单"}
          </button>
        )}
      </div>

      {tab === "book" ? (
        orderbook && (asks.length > 0 || bids.length > 0) ? (
          <div className="space-y-2">
            {/* Bid / Ask balance ratio */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-num">
                <span className="text-[var(--up)]">买盘 {bidRatio}% ({fmtVol(bidTotal)})</span>
                <span className="text-[var(--down)]">卖盘 {100 - bidRatio}% ({fmtVol(askTotal)})</span>
              </div>
              <div className="h-1.5 w-full rounded-full overflow-hidden bg-[var(--down)]/30 flex">
                <div
                  className="h-full bg-[var(--up)] transition-all duration-300"
                  style={{ width: `${bidRatio}%` }}
                />
              </div>
            </div>

            {/* Asks (top, highest to lowest) */}
            <div className="space-y-0.5 font-num text-[11px]">
              {asks.map((lvl, idx) => {
                const pct = Math.max(4, Math.round((lvl.volume / maxVol) * 100));
                const rank = asks.length - idx;
                return (
                  <div
                    key={`ask-${lvl.price}`}
                    className="relative flex items-center justify-between px-1.5 py-0.5 rounded-[2px] overflow-hidden"
                  >
                    <div
                      className="absolute inset-y-0 right-0 bg-[var(--down)]/12 pointer-events-none transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                    <span className="relative text-[10px] text-[var(--text-muted)] w-6">卖{rank}</span>
                    <span className="relative font-medium text-[var(--down)]">
                      {formatPrice(lvl.price)}
                    </span>
                    <span className="relative text-[var(--text-primary)] text-right flex-1">
                      {fmtVol(lvl.volume)}
                    </span>
                    <span className="relative text-[10px] text-[var(--text-muted)] w-8 text-right">
                      ({lvl.orders})
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-dashed border-[var(--border-subtle)]" />

            {/* Bids (bottom, highest to lowest) */}
            <div className="space-y-0.5 font-num text-[11px]">
              {bids.map((lvl, idx) => {
                const pct = Math.max(4, Math.round((lvl.volume / maxVol) * 100));
                return (
                  <div
                    key={`bid-${lvl.price}`}
                    className="relative flex items-center justify-between px-1.5 py-0.5 rounded-[2px] overflow-hidden"
                  >
                    <div
                      className="absolute inset-y-0 right-0 bg-[var(--up)]/12 pointer-events-none transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                    <span className="relative text-[10px] text-[var(--text-muted)] w-6">买{idx + 1}</span>
                    <span className="relative font-medium text-[var(--up)]">
                      {formatPrice(lvl.price)}
                    </span>
                    <span className="relative text-[var(--text-primary)] text-right flex-1">
                      {fmtVol(lvl.volume)}
                    </span>
                    <span className="relative text-[10px] text-[var(--text-muted)] w-8 text-right">
                      ({lvl.orders})
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="py-5 text-center text-[11px] text-[var(--text-muted)]">
            等待 Moomoo LV2 买卖盘推送...
          </div>
        )
      ) : (
        <div className="space-y-2">
          {/* Active Buy vs Sell turnover summary */}
          {trades.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-num">
                <span className="text-[var(--up)]">主买 {fmtTurnover(tapeFlow.buy)}</span>
                <span className="text-[var(--text-muted)]">
                  净流{" "}
                  <strong className={tapeFlow.net >= 0 ? "text-[var(--up)]" : "text-[var(--down)]"}>
                    {tapeFlow.net >= 0 ? "+" : "-"}
                    {fmtTurnover(Math.abs(tapeFlow.net))}
                  </strong>
                </span>
                <span className="text-[var(--down)]">主卖 {fmtTurnover(tapeFlow.sell)}</span>
              </div>
              <div className="h-1.5 w-full rounded-full overflow-hidden bg-[var(--down)]/30 flex">
                <div
                  className="h-full bg-[var(--up)] transition-all duration-300"
                  style={{ width: `${tapeFlow.buyPct}%` }}
                />
              </div>
            </div>
          )}

          {visibleTrades.length === 0 ? (
            <div className="py-5 text-center text-[11px] text-[var(--text-muted)]">
              {blocksOnly ? "近期暂无单笔 ≥$50K 大单成交" : "等待逐笔成交推送..."}
            </div>
          ) : (
            <div className="max-h-[260px] overflow-y-auto divide-y divide-[var(--border-subtle)]/60 font-num text-[11px]">
              {visibleTrades.map((t) => (
                <div
                  key={t.id}
                  className={`flex items-center justify-between gap-1.5 py-1 px-1 ${
                    t.is_block
                      ? "bg-[var(--accent-warn-soft)]/50 border-l-2 border-[var(--accent-warn)]"
                      : ""
                  }`}
                >
                  <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                    {fmtTime(t.ts)}
                  </span>
                  <span
                    className={`font-medium shrink-0 ${
                      t.side === "buy"
                        ? "text-[var(--up)]"
                        : t.side === "sell"
                          ? "text-[var(--down)]"
                          : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {formatPrice(t.price)}
                  </span>
                  <span className="text-[var(--text-primary)] text-right flex-1 truncate">
                    {fmtVol(t.volume)}
                  </span>
                  <span
                    className={`text-[10px] text-right shrink-0 w-14 ${
                      t.is_block ? "text-[var(--accent-warn)] font-semibold" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {fmtTurnover(t.turnover)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
