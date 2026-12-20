import { useEffect, useMemo, useState } from "react";

export type SessionPhase = "pre" | "regular" | "post" | "overnight" | "closed";

export interface MarketSessionState {
  phase: SessionPhase;
  label: string;
  color: string;
  /** 0-100 position of "now" on the 24h ET clock */
  nowPct: number;
  isOpen: boolean;
  hint: string;
  detail: string;
}

const PHASE_META: Record<SessionPhase, { label: string; color: string }> = {
  pre: { label: "盘前", color: "var(--session-pre)" },
  regular: { label: "盘中", color: "var(--session-regular)" },
  post: { label: "盘后", color: "var(--session-post)" },
  overnight: { label: "夜盘", color: "var(--session-overnight)" },
  closed: { label: "休市", color: "var(--text-muted)" },
};

const SEGMENTS: Array<{ phase: SessionPhase; start: number; end: number }> = [
  { phase: "pre", start: 240, end: 570 },
  { phase: "regular", start: 570, end: 960 },
  { phase: "post", start: 960, end: 1200 },
  { phase: "overnight", start: 1200, end: 1440 },
  { phase: "overnight", start: 0, end: 240 },
];

function etNow(): { weekday: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "0";
  const hour = Number(get("hour")) % 24;
  return { weekday: get("weekday"), minutes: hour * 60 + Number(get("minute")) };
}

function fmtDuration(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

function computeSession(): MarketSessionState {
  const { weekday, minutes } = etNow();
  const isWeekend = weekday === "Sat" || weekday === "Sun";
  const nowPct = (minutes / 1440) * 100;

  // Sunday 20:00 ET opens the overnight session for Monday; Saturday and Sunday daytime
  // (as well as Friday after 20:00 ET) are closed.
  const weekendOvernight = weekday === "Sun" && minutes >= 1200;
  if ((isWeekend && !weekendOvernight) || (weekday === "Fri" && minutes >= 1200)) {
    const meta = PHASE_META.closed;
    return {
      phase: "closed",
      ...meta,
      nowPct,
      isOpen: false,
      hint: "美股交易所周末休市（仅部分券商 24/7 ATS 可限价交易）",
      detail: "交易所休市",
    };
  }

  for (const seg of SEGMENTS) {
    if (minutes >= seg.start && minutes < seg.end) {
      const meta = PHASE_META[seg.phase];
      const elapsed = minutes - seg.start;
      const remaining = seg.end - minutes;
      const detail =
        seg.phase === "regular"
          ? `已开盘 ${fmtDuration(elapsed)} · 距收盘 ${fmtDuration(remaining)}`
          : seg.phase === "pre"
            ? `距开盘 ${fmtDuration(remaining)}`
            : seg.phase === "post"
              ? `距盘后结束 ${fmtDuration(remaining)}`
              : `距夜盘结束 ${fmtDuration(remaining)}`;
      return {
        phase: seg.phase,
        ...meta,
        nowPct,
        isOpen: seg.phase === "regular",
        hint: `${meta.label} · ${detail}`,
        detail,
      };
    }
  }

  const meta = PHASE_META.closed;
  const nextOpen = minutes < 240 ? 240 - minutes : 1440 - minutes + 240;
  return {
    phase: "closed",
    ...meta,
    nowPct,
    isOpen: false,
    hint: `休市 · 距离开盘 ${fmtDuration(nextOpen)}`,
    detail: `距离开盘 ${fmtDuration(nextOpen)}`,
  };
}

export function useMarketSession(): MarketSessionState {
  const [state, setState] = useState<MarketSessionState>(() => computeSession());

  useEffect(() => {
    const tick = () => setState(computeSession());
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  return state;
}

/**
 * Ultra-thin 24h US session rail (pre / regular / post) meant to sit on the
 * bottom edge of the sticky top header, with a breathing marker at "now".
 */
export function MarketSessionRail() {
  const session = useMarketSession();
  const segments = useMemo(
    () =>
      SEGMENTS.map((seg) => ({
        ...seg,
        color: PHASE_META[seg.phase].color,
        left: (seg.start / 1440) * 100,
        width: ((seg.end - seg.start) / 1440) * 100,
      })),
    [],
  );

  return (
    <div
      aria-hidden="true"
      title={`美股时段：${session.hint}（美东时间）`}
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-visible"
    >
      {segments.map((seg) => (
        <span
          key={`${seg.phase}-${seg.start}`}
          className="absolute top-0 h-full"
          style={{
            left: `${seg.left}%`,
            width: `${seg.width}%`,
            backgroundColor: seg.color,
            opacity: session.phase === seg.phase ? 0.55 : 0.22,
          }}
        />
      ))}
      <span
        className="absolute top-1/2 h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--bg-surface)]"
        style={{
          left: `${session.nowPct}%`,
          backgroundColor: session.color,
          color: session.color,
        }}
      >
        {session.isOpen && (
          <span
            className="session-pulse absolute inset-0 rounded-full"
            style={{ backgroundColor: session.color }}
          />
        )}
      </span>
    </div>
  );
}

/**
 * Compact pill for page headers: phase + live pulse dot + time-to-close.
 */
export function MarketSessionPill() {
  const session = useMarketSession();
  return (
    <span
      title={`美股时段（美东时间）：${session.hint}`}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-2.5 text-[11px] text-[var(--text-secondary)] whitespace-nowrap"
    >
      <span className="relative flex h-1.5 w-1.5 shrink-0">
        {session.isOpen && (
          <span
            className="session-pulse absolute inline-flex h-full w-full rounded-full"
            style={{ backgroundColor: session.color }}
          />
        )}
        <span
          className="relative inline-flex h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: session.color }}
        />
      </span>
      <span className="font-medium text-[var(--text-primary)]">{session.label}</span>
      <span className="font-num text-[var(--text-muted)] hidden sm:inline">{session.detail}</span>
    </span>
  );
}
