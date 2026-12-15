import { Link } from "react-router-dom";

export interface ParsedOptionFlow {
  side: string;
  symbol: string;
  contract: string;
  optionType: "Call" | "Put";
  expiry: string;
  dte: string;
  window: string;
  premium: string;
  avgPrice: string;
  volume: string;
  oi: string;
  volOiRatio: string;
  otmPct: string;
  bidPct: number | null;
  askPct: number | null;
  multiLegPct: string;
}

export function parseOptionFlowText(text: string): ParsedOptionFlow | null {
  if (!text.includes("#期权") && !text.includes("期权异动")) {
    return null;
  }
  const sideMatch = text.match(/(Ask侧|Bid侧)/);
  const contractMatch = text.match(
    /\$([A-Z]{1,5}(?:[.-][A-Z])?)\s*[｜|]\s*([^｜|\n]+?(Call|Put))\s*[｜|]\s*([^\n]+)/i,
  );
  if (!contractMatch) return null;

  const symbol = contractMatch[1]?.toUpperCase() ?? "";
  const contract = contractMatch[2]?.trim() ?? "";
  const optionType: "Call" | "Put" = contractMatch[3]?.toLowerCase() === "put" ? "Put" : "Call";
  const expiryRaw = contractMatch[4]?.trim() ?? "";
  const [expiryPart, dtePart] = expiryRaw.split("·").map((s) => s.trim());

  const extractField = (pat: RegExp): string => text.match(pat)?.[1]?.trim() ?? "—";
  const bidAskMatch = text.match(/Bid[／/]Ask\s*占比[：:]\s*(\d+)%[／/](\d+)%/);

  return {
    side: sideMatch?.[1] ?? "",
    symbol,
    contract,
    optionType,
    expiry: (expiryPart ?? expiryRaw).replace("到期", "").trim(),
    dte: dtePart ?? "",
    window: extractField(/统计窗口[：:]\s*([^\n·]+)/),
    premium: extractField(/权利金[：:]\s*([^\n·]+)/),
    avgPrice: extractField(/平均成交价[：:]\s*([^\n·]+)/),
    volume: extractField(/(?:区间)?成交量[：:]\s*([^\n·]+)/),
    oi: extractField(/未平仓量[：:]\s*([^\n·]+)/),
    volOiRatio: extractField(/成交量[／/]未平仓量[：:]\s*([^\n·]+)/),
    otmPct: extractField(/价外程度[：:]\s*([^\n·]+)/),
    bidPct: bidAskMatch ? Number(bidAskMatch[1]) : null,
    askPct: bidAskMatch ? Number(bidAskMatch[2]) : null,
    multiLegPct: extractField(/多腿成交量占比[：:]\s*([^\n·]+)/),
  };
}

export function formatOptionFlowOneLiner(flow: ParsedOptionFlow): string {
  const parts = [
    flow.contract,
    flow.side,
    flow.expiry ? `${flow.expiry} 到期` : "",
    flow.premium !== "—" ? `权利金 ${flow.premium}` : "",
    flow.volOiRatio !== "—" ? `Vol/OI ${flow.volOiRatio}` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

export function OptionFlowCard({ flow }: { flow: ParsedOptionFlow }) {
  const bid = flow.bidPct ?? 0;
  const ask = flow.askPct ?? 0;
  const totalPct = Math.max(1, bid + ask);
  const bidWidth = Math.round((bid / totalPct) * 100);
  const askWidth = Math.max(0, 100 - bidWidth);

  return (
    <div className="mt-2 space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
      {/* Contract Headline */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/stock/${flow.symbol}`}
            className="font-mono text-sm font-bold text-[var(--text-primary)] hover:text-sky-500"
          >
            ${flow.symbol}
          </Link>
          <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
            {flow.contract}
          </span>
          <span className="font-mono text-xs text-[var(--text-muted)]">{flow.expiry} 到期</span>
          {flow.dte && (
            <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
              {flow.dte}
            </span>
          )}
        </div>
        {flow.window !== "—" && (
          <span className="text-[11px] text-[var(--text-muted)]">窗口 {flow.window}</span>
        )}
      </div>

      {/* 3-Column Visual Metrics */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2">
          <div className="text-[10px] text-[var(--text-muted)]">权利金 / 均价</div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--text-primary)]">
            {flow.premium}
          </div>
          <div className="font-mono text-[10px] text-[var(--text-muted)]">均价 {flow.avgPrice}</div>
        </div>

        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2">
          <div className="text-[10px] text-[var(--text-muted)]">成交量 / 未平仓</div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--text-primary)]">
            {flow.volume} / {flow.oi}
          </div>
          <div className="font-mono text-[10px] text-[var(--text-muted)]">
            Vol/OI {flow.volOiRatio}
          </div>
        </div>

        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2">
          <div className="text-[10px] text-[var(--text-muted)]">价外 / 多腿占比</div>
          <div className="mt-0.5 font-mono text-xs font-bold text-[var(--text-primary)]">
            价外 {flow.otmPct}
          </div>
          <div className="font-mono text-[10px] text-[var(--text-muted)]">
            多腿 {flow.multiLegPct}
          </div>
        </div>
      </div>

      {/* Bid / Ask Ratio Bar (neutral contrast so it never clashes with Bullish/Bearish) */}
      {flow.bidPct !== null && flow.askPct !== null && (
        <div className="space-y-1">
          <div className="flex items-center justify-between font-mono text-[10px]">
            <span className="text-[var(--text-muted)]">Bid {flow.bidPct}%</span>
            <span className="font-medium text-[var(--text-primary)]">
              {flow.side || (ask >= bid ? "Ask 主导" : "Bid 主导")}
            </span>
            <span className="text-[var(--text-muted)]">Ask {flow.askPct}%</span>
          </div>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
            <div
              className="bg-slate-400/70 dark:bg-slate-500/70"
              style={{ width: `${bidWidth}%` }}
            />
            <div className="bg-sky-500/80" style={{ width: `${askWidth}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}
