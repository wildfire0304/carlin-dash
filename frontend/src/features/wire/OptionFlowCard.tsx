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
    <div className="mt-1.5 space-y-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45 px-2.5 py-2 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Link
            to={`/stock/${flow.symbol}?tab=news`}
            className="font-num text-xs font-bold text-[var(--text-primary)] hover:text-[var(--accent-brand)]"
          >
            ${flow.symbol}
          </Link>
          <span className="rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-1.5 py-0.5 font-num text-[11px] font-semibold text-[var(--text-primary)]">
            {flow.contract}
          </span>
          <span className="font-num text-[var(--text-muted)]">{flow.expiry} 到期</span>
          {flow.dte && (
            <span className="rounded bg-[var(--bg-surface)] px-1 py-0.5 font-num text-[10px] text-[var(--text-muted)]">
              {flow.dte}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {flow.window !== "—" && (
            <span className="font-num text-[10px] text-[var(--text-muted)]">
              窗口 {flow.window}
            </span>
          )}
          {flow.bidPct !== null && flow.askPct !== null && (
            <div className="flex items-center gap-1.5 font-num text-[10px]">
              <span className="font-medium text-[var(--text-primary)]">
                {flow.side || (ask >= bid ? "Ask 主导" : "Bid 主导")}
              </span>
              <span className="text-[var(--text-muted)]">
                {flow.bidPct}%/{flow.askPct}%
              </span>
              <div className="flex h-1.5 w-14 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                <div className="bg-[var(--text-muted)]/45" style={{ width: `${bidWidth}%` }} />
                <div className="bg-[var(--accent-brand)]/85" style={{ width: `${askWidth}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-num text-[11px] text-[var(--text-secondary)]">
        <span>
          <span className="text-[var(--text-muted)]">权利金 </span>
          <strong className="text-[var(--text-primary)]">{flow.premium}</strong>
        </span>
        <span>
          <span className="text-[var(--text-muted)]">均价 </span>
          {flow.avgPrice}
        </span>
        <span>
          <span className="text-[var(--text-muted)]">量/OI </span>
          {flow.volume}/{flow.oi}
          {flow.volOiRatio !== "—" && ` (${flow.volOiRatio})`}
        </span>
        <span>
          <span className="text-[var(--text-muted)]">价外 </span>
          {flow.otmPct}
        </span>
        {flow.multiLegPct !== "—" && (
          <span>
            <span className="text-[var(--text-muted)]">多腿 </span>
            {flow.multiLegPct}
          </span>
        )}
      </div>
    </div>
  );
}
