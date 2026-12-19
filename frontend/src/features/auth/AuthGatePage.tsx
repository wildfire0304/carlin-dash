import { useLoginMutation, useRegisterMutation } from "@/features/auth/api";
import { BrandLogo } from "@/shared/components/BrandLogo";
import { KeyRound, Loader2, Lock, User } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

interface AuthGatePageProps {
  needsBootstrap?: boolean;
}

/** Deterministic pseudo-random OHLC series for the hero K-line backdrop. */
const HERO_CANDLES = (() => {
  let price = 100;
  let seed = 20260417;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return Array.from({ length: 96 }, (_, i) => {
    const open = price;
    const close = Math.max(52, open + (rand() - 0.462) * 6.2);
    const high = Math.max(open, close) + rand() * 3;
    const low = Math.min(open, close) - rand() * 3;
    price = close;
    return { i, open, close, high, low };
  });
})();

const HERO_Y = (p: number) => 360 - (p - 55) * 4.2;

function HeroCandles() {
  const chart = (
    <svg
      viewBox="0 0 1920 420"
      preserveAspectRatio="none"
      className="h-full w-1/2 shrink-0"
      role="presentation"
    >
      {[90, 190, 290].map((y) => (
        <line
          key={y}
          x1="0"
          x2="1920"
          y1={y}
          y2={y}
          stroke="rgba(24,24,27,0.08)"
          strokeDasharray="3 7"
          strokeWidth="1"
        />
      ))}
      {HERO_CANDLES.map((c) => {
        const up = c.close >= c.open;
        const color = up ? "#059669" : "#e11d48";
        const bodyTop = HERO_Y(Math.max(c.open, c.close));
        const bodyH = Math.max(2, Math.abs(HERO_Y(c.open) - HERO_Y(c.close)));
        return (
          <g key={c.i} opacity={0.28}>
            <line
              x1={c.i * 20 + 10}
              x2={c.i * 20 + 10}
              y1={HERO_Y(c.high)}
              y2={HERO_Y(c.low)}
              stroke={color}
              strokeWidth="1.2"
            />
            <rect x={c.i * 20 + 5.5} y={bodyTop} width="9" height={bodyH} fill={color} />
          </g>
        );
      })}
    </svg>
  );
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[40%] overflow-hidden"
      style={{
        maskImage:
          "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 45%, rgba(0,0,0,0.9) 100%)",
        WebkitMaskImage:
          "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 45%, rgba(0,0,0,0.9) 100%)",
      }}
    >
      <div className="login-candle-track flex h-full w-[200%]">
        {chart}
        {chart}
      </div>
    </div>
  );
}

const inputCls =
  "h-9 w-full rounded-[var(--radius-control)] border-[1.5px] border-[#18181b] bg-[#ffffff] pl-8 pr-3 text-[13px] text-[#18181b] placeholder:text-[#71717a] outline-none transition-all focus:border-[#0284c7] focus:shadow-[2px_2px_0_#0284c7]";

const labelCls =
  "mb-1.5 block font-num text-[10px] font-bold uppercase tracking-[0.16em] text-[#52525b]";

const FEATURES: Array<{ index: string; title: string; desc: string }> = [
  {
    index: "01",
    title: "MARKET PULSE",
    desc: "Indices, VIX term structure, four-factor sentiment and sector rotation in one glance.",
  },
  {
    index: "02",
    title: "SUPPLY CHAIN",
    desc: "15 thematic tracks, AI value-chain mapping and a 570-stock screening universe.",
  },
  {
    index: "03",
    title: "SIGNAL FEED",
    desc: "Real-time wire, SEC 8-K filings, options flow and de-noised social signals.",
  },
];

const TAPE_ITEMS = [
  "S&P 500",
  "NASDAQ 100",
  "RUSSELL 2000",
  "VIX",
  "DXY",
  "US 10Y",
  "WTI",
  "GOLD",
  "BTC",
  "AI SUPPLY CHAIN",
  "SEC 8-K",
  "OPTIONS FLOW",
  "EARNINGS CALENDAR",
  "SECTOR ROTATION",
];

export function AuthGatePage({ needsBootstrap = false }: AuthGatePageProps) {
  const uid = useId();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [account, setAccount] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const loginMutation = useLoginMutation();
  const registerMutation = useRegisterMutation();

  const isPending = loginMutation.isPending || registerMutation.isPending;
  const serverError =
    mode === "login" ? loginMutation.error?.message : registerMutation.error?.message;
  const errorMessage = localError || serverError || null;

  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setLocalError(null);
    loginMutation.reset();
    registerMutation.reset();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (mode === "login") {
      if (!account.trim() || !password) {
        setLocalError("Enter your username and password");
        return;
      }
      try {
        await loginMutation.mutateAsync({ account: account.trim(), password });
      } catch {
        // Error captured in mutation.error
      }
      return;
    }

    const cleanUser = username.trim();
    if (cleanUser.length < 2) {
      setLocalError("Username needs at least 2 characters");
      return;
    }
    if (password.length < 6) {
      setLocalError("Password needs at least 6 characters");
      return;
    }
    if (password !== confirmPassword) {
      setLocalError("Passwords do not match");
      return;
    }
    if (!needsBootstrap && !inviteCode.trim()) {
      setLocalError("An invite code is required");
      return;
    }

    try {
      await registerMutation.mutateAsync({
        username: cleanUser,
        password,
        invite_code: inviteCode.trim() || undefined,
      });
    } catch {
      // Error captured in mutation.error
    }
  };

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-[#f4f1ea] text-[#18181b]">
      {/* Subtle coordinate paper grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(24,24,27,0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(24,24,27,0.05) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      {/* Drifting K-line backdrop */}
      <HeroCandles />

      {/* Top bar */}
      <header className="relative z-10 flex h-[calc(4rem_+_env(safe-area-inset-top))] shrink-0 items-center justify-between border-b-2 border-[#18181b] bg-[#faf8f3] px-6 pt-[env(safe-area-inset-top)] lg:px-10">
        <div className="flex items-center gap-2.5">
          <BrandLogo size={26} />
          <span className="text-sm font-bold tracking-tight text-[#18181b]">Carlin Dash</span>
          <span className="ml-1 hidden font-num text-[10px] font-bold tracking-[0.2em] text-[#52525b] sm:inline">
            EQUITY TERMINAL
          </span>
        </div>
        <div className="flex items-center gap-4 font-num text-[10px] font-bold tracking-[0.16em] text-[#52525b]">
          <span className="hidden items-center gap-1.5 md:inline-flex">
            <span className="relative flex h-2 w-2">
              <span className="session-pulse absolute inline-flex h-full w-full rounded-full bg-emerald-600 text-emerald-600" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600" />
            </span>
            US EQUITIES
          </span>
          <span className="hidden rounded-[2px] border-[1.5px] border-[#18181b] bg-[#ffffff] px-2 py-0.5 text-[#18181b] sm:inline">
            INVITE ONLY
          </span>
        </div>
      </header>

      {/* Main */}
      <main className="relative z-10 mx-auto grid w-full max-w-[1280px] flex-1 items-center gap-12 px-6 py-10 lg:grid-cols-[minmax(0,1fr)_388px] lg:gap-16 lg:px-10 lg:py-12">
        {/* Left: editorial terminal brand stage */}
        <section className="hidden flex-col lg:flex">
          <div className="inline-flex w-fit items-center gap-2 rounded-[2px] border-[1.5px] border-[#18181b] bg-[#18181b] px-2.5 py-1 font-num text-[10px] font-bold tracking-[0.22em] text-[#faf8f3]">
            US EQUITIES · INTRADAY INTELLIGENCE
          </div>

          <div className="mt-7 font-sans text-6xl font-black italic tracking-tighter text-[#18181b] leading-[0.95]">
            CARLIN <span className="text-[#0284c7]">DASH</span>
          </div>
          <div className="mt-2 font-num text-sm font-bold tracking-[0.3em] text-[#52525b]">
            EQUITY TERMINAL
          </div>

          <p className="mt-6 max-w-[480px] text-[14px] leading-relaxed text-[#52525b]">
            A single-screen research terminal for US equities — price action, supply chain,
            sentiment and signal, built for people who actually watch the tape.
          </p>

          <div className="mt-8 max-w-[560px] border-t-2 border-[#18181b]">
            {FEATURES.map((f) => (
              <div
                key={f.index}
                className="grid grid-cols-[44px_140px_minmax(0,1fr)] items-baseline gap-4 border-b border-[#d6d3cd] py-4"
              >
                <span className="font-num text-[11px] font-bold text-[#0284c7]">{f.index}</span>
                <span className="font-num text-[11px] font-bold tracking-[0.14em] text-[#18181b]">
                  {f.title}
                </span>
                <span className="text-xs leading-relaxed text-[#52525b]">{f.desc}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Right: crisp light Neo-Brutalism login card */}
        <section className="mx-auto w-full max-w-[388px] lg:mx-0">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <BrandLogo size={40} />
            <div>
              <div className="text-[20px] font-bold leading-none tracking-tight text-[#18181b]">
                Carlin Dash
              </div>
              <div className="mt-1 font-num text-[10px] font-bold tracking-[0.2em] text-[#52525b]">
                EQUITY TERMINAL
              </div>
            </div>
          </div>

          <div className="rounded-[4px] border-[1.5px] border-[#27272a] bg-[#ffffff] p-5 shadow-[4px_4px_0_rgba(24,24,27,0.14)]">
            <div className="mb-5 flex items-center justify-between font-num text-[10px] font-bold tracking-[0.18em] text-[#52525b]">
              <span>MEMBER ACCESS</span>
              <span className="rounded-[2px] border border-[#0284c7]/40 bg-[#0284c7]/10 px-1.5 py-0.5 text-[#0284c7]">
                INVITE ONLY
              </span>
            </div>

            <div className="mb-5 grid grid-cols-2 gap-1 rounded-[4px] border-[1.5px] border-[#18181b] bg-[#eae5da] p-1">
              <button
                type="button"
                onClick={() => switchMode("login")}
                className={`h-8 rounded-[2px] font-num text-[11px] font-bold tracking-[0.12em] transition-all cursor-pointer ${
                  mode === "login"
                    ? "bg-[#18181b] text-[#faf8f3] shadow-[2px_2px_0_rgba(24,24,27,0.3)]"
                    : "text-[#52525b] hover:text-[#18181b]"
                }`}
              >
                SIGN IN
              </button>
              <button
                type="button"
                onClick={() => switchMode("register")}
                className={`h-8 rounded-[2px] font-num text-[11px] font-bold tracking-[0.12em] transition-all cursor-pointer ${
                  mode === "register"
                    ? "bg-[#18181b] text-[#faf8f3] shadow-[2px_2px_0_rgba(24,24,27,0.3)]"
                    : "text-[#52525b] hover:text-[#18181b]"
                }`}
              >
                INVITE CODE
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "login" ? (
                <div>
                  <label htmlFor={`${uid}-account`} className={labelCls}>
                    Username or Email
                  </label>
                  <div className="relative">
                    <User className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#52525b]" />
                    <input
                      id={`${uid}-account`}
                      type="text"
                      autoComplete="username"
                      value={account}
                      onChange={(e) => setAccount(e.target.value)}
                      placeholder="Enter username"
                      className={inputCls}
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor={`${uid}-username`} className={labelCls}>
                    Username
                  </label>
                  <div className="relative">
                    <User className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#52525b]" />
                    <input
                      id={`${uid}-username`}
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="2–32 characters"
                      className={inputCls}
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor={`${uid}-password`} className={labelCls}>
                  Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#52525b]" />
                  <input
                    id={`${uid}-password`}
                    type="password"
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === "login" ? "Enter password" : "At least 6 characters"}
                    className={inputCls}
                  />
                </div>
              </div>

              {mode === "register" && (
                <>
                  <div>
                    <label htmlFor={`${uid}-confirm`} className={labelCls}>
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#52525b]" />
                      <input
                        id={`${uid}-confirm`}
                        type="password"
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repeat password"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor={`${uid}-invite`} className={labelCls}>
                      Invite Code{" "}
                      <span className="normal-case tracking-normal text-[#71717a]">
                        {needsBootstrap ? "(optional for first admin)" : "(required)"}
                      </span>
                    </label>
                    <div className="relative">
                      <KeyRound className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#52525b]" />
                      <input
                        id={`${uid}-invite`}
                        type="text"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder={needsBootstrap ? "Optional" : "Enter invite code"}
                        className={`${inputCls} font-num uppercase placeholder:normal-case`}
                      />
                    </div>
                  </div>
                </>
              )}

              {errorMessage && (
                <div className="rounded-[4px] border-[1.5px] border-rose-600 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {errorMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={isPending}
                className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[4px] border border-[#27272a] bg-[#0284c7] font-num text-[11px] font-bold tracking-[0.14em] text-white shadow-[2px_2px_0_rgba(24,24,27,0.28)] transition-all hover:-translate-x-px hover:-translate-y-px hover:shadow-[3px_3px_0_rgba(24,24,27,0.34)] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none disabled:opacity-60"
              >
                {isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{mode === "login" ? "ENTER TERMINAL" : "CREATE ACCOUNT"}</span>
              </button>
            </form>

            <div className="mt-5 flex items-center justify-between border-t border-[#d6d3cd] pt-3.5 font-num text-[9px] font-bold tracking-[0.12em] text-[#71717a]">
              <span>RESEARCH USE ONLY</span>
              <span>NOT INVESTMENT ADVICE</span>
            </div>
          </div>
        </section>
      </main>

      {/* Bottom feature tape */}
      <footer className="relative z-10 h-[calc(2.25rem_+_env(safe-area-inset-bottom))] shrink-0 overflow-hidden border-t-2 border-[#18181b] bg-[#eae5da] pb-[env(safe-area-inset-bottom)]">
        <div className="login-tape-track flex h-full w-max items-center gap-8 pl-6 font-num text-[10px] font-bold tracking-[0.18em] text-[#52525b]">
          {[...TAPE_ITEMS, ...TAPE_ITEMS].map((item, i) => (
            <span
              key={`${item}-${i.toString()}`}
              className="inline-flex shrink-0 items-center gap-8 whitespace-nowrap"
            >
              <span>{item}</span>
              <span className="h-1 w-1 bg-[#18181b]" />
            </span>
          ))}
        </div>
      </footer>
    </div>
  );
}
