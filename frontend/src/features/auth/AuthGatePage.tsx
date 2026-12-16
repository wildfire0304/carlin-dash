import { useLoginMutation, useRegisterMutation } from "@/features/auth/api";
import { BrandLogo } from "@/shared/components/BrandLogo";
import { KeyRound, Loader2, Lock, User } from "lucide-react";
import { type CSSProperties, type FormEvent, type MouseEvent, useId, useState } from "react";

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
          stroke="rgba(148,163,184,0.09)"
          strokeDasharray="3 7"
          strokeWidth="1"
        />
      ))}
      {HERO_CANDLES.map((c) => {
        const up = c.close >= c.open;
        const color = up ? "#34d399" : "#fb7185";
        const bodyTop = HERO_Y(Math.max(c.open, c.close));
        const bodyH = Math.max(2, Math.abs(HERO_Y(c.open) - HERO_Y(c.close)));
        return (
          <g key={c.i} opacity={0.5}>
            <line
              x1={c.i * 20 + 10}
              x2={c.i * 20 + 10}
              y1={HERO_Y(c.high)}
              y2={HERO_Y(c.low)}
              stroke={color}
              strokeWidth="1.1"
            />
            <rect x={c.i * 20 + 5.5} y={bodyTop} width="9" height={bodyH} rx="1" fill={color} />
          </g>
        );
      })}
    </svg>
  );
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[42%] overflow-hidden"
      style={{
        maskImage:
          "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 42%, rgba(0,0,0,0.9) 100%)",
        WebkitMaskImage:
          "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 42%, rgba(0,0,0,0.9) 100%)",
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
  "h-9 w-full rounded-md border border-white/10 bg-black/35 pl-8 pr-3 text-[13px] text-slate-100 placeholder:text-slate-600 outline-none transition-all duration-200 focus:border-sky-400/60 focus:bg-black/45 focus:ring-2 focus:ring-sky-400/10";

const labelCls =
  "mb-1.5 block font-num text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500";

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

  const handleCardMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
  };

  const cardStyle = {
    boxShadow:
      "0 40px 90px -36px rgba(0,0,0,0.9), 0 0 0 1px rgba(255,255,255,0.03), inset 0 1px 0 rgba(255,255,255,0.09)",
    "--spotlight": "rgba(125,211,252,0.6)",
  } as CSSProperties;

  const outlineStyle = {
    WebkitTextStroke: "1.5px rgba(148,163,184,0.5)",
    color: "transparent",
  } as CSSProperties;

  return (
    <div
      className="relative flex min-h-dvh flex-col overflow-hidden bg-[#05070c] text-slate-100"
      style={{
        backgroundImage:
          "radial-gradient(56% 52% at 8% 0%, rgba(37,99,235,0.24), transparent 72%), radial-gradient(42% 40% at 94% 88%, rgba(16,185,129,0.10), transparent 72%)",
      }}
    >
      {/* Coordinate grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(148,163,184,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.06) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          maskImage: "radial-gradient(92% 82% at 36% 38%, #000 28%, transparent 100%)",
          WebkitMaskImage: "radial-gradient(92% 82% at 36% 38%, #000 28%, transparent 100%)",
        }}
      />

      {/* Drifting K-line backdrop */}
      <HeroCandles />

      {/* Left scrim keeps the brand copy crisp over the candle band */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] hidden lg:block"
        style={{
          background:
            "linear-gradient(90deg, rgba(5,7,12,0.94) 0%, rgba(5,7,12,0.86) 36%, rgba(5,7,12,0.4) 54%, rgba(5,7,12,0) 70%)",
        }}
      />

      {/* Oversized ghost monogram behind the brand stage */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-24 z-[2] hidden opacity-[0.05] lg:block"
      >
        <BrandLogo size={560} />
      </div>

      {/* Top bar */}
      <header className="relative z-10 flex h-16 shrink-0 items-center justify-between border-b border-white/[0.06] px-6 lg:px-10">
        <div className="flex items-center gap-2.5">
          <BrandLogo size={26} />
          <span className="text-sm font-semibold tracking-tight text-white">Carlin Dash</span>
          <span className="ml-1 hidden font-num text-[10px] tracking-[0.2em] text-slate-500 sm:inline">
            EQUITY TERMINAL
          </span>
        </div>
        <div className="flex items-center gap-4 font-num text-[10px] tracking-[0.16em] text-slate-500">
          <span className="hidden items-center gap-1.5 md:inline-flex">
            <span className="relative flex h-1.5 w-1.5">
              <span className="session-pulse absolute inline-flex h-full w-full rounded-full bg-emerald-400 text-emerald-400" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
            </span>
            US EQUITIES
          </span>
          <span className="hidden sm:inline">INVITE ONLY</span>
        </div>
      </header>

      {/* Main */}
      <main className="relative z-10 mx-auto grid w-full max-w-[1280px] flex-1 items-center gap-12 px-6 py-10 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-16 lg:px-10 lg:py-12">
        {/* Left: oversized brand stage */}
        <section className="hidden flex-col lg:flex">
          <div className="font-num text-[11px] tracking-[0.3em] text-sky-400/80">
            US EQUITIES · INTRADAY INTELLIGENCE
          </div>

          <div className="mt-6 flex items-center gap-5">
            <div
              className="rounded-[18px] shadow-[0_24px_60px_-20px_rgba(29,78,216,0.9),inset_0_1px_0_rgba(255,255,255,0.35)]"
              style={{ lineHeight: 0 }}
            >
              <BrandLogo size={84} />
            </div>
            <div className="min-w-0">
              <div className="text-[76px] font-semibold leading-[0.88] tracking-[-0.055em] text-white xl:text-[92px]">
                Carlin
              </div>
              <div
                className="text-[76px] font-semibold leading-[0.88] tracking-[-0.055em] xl:text-[92px]"
                style={outlineStyle}
              >
                Dash
              </div>
            </div>
          </div>

          <p className="mt-7 max-w-[480px] text-[14px] leading-relaxed text-slate-400">
            A single-screen research terminal for US equities — price action, supply chain,
            sentiment and signal, built for people who actually watch the tape.
          </p>

          <div className="mt-9 max-w-[560px] border-t border-white/[0.07]">
            {FEATURES.map((f) => (
              <div
                key={f.index}
                className="grid grid-cols-[44px_140px_minmax(0,1fr)] items-baseline gap-4 border-b border-white/[0.07] py-4"
              >
                <span className="font-num text-[11px] text-sky-400/70">{f.index}</span>
                <span className="font-num text-[11px] tracking-[0.14em] text-slate-100">
                  {f.title}
                </span>
                <span className="text-xs leading-relaxed text-slate-500">{f.desc}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Right: login card */}
        <section className="mx-auto w-full max-w-[380px] lg:mx-0">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <BrandLogo size={40} />
            <div>
              <div className="text-[20px] font-semibold leading-none tracking-tight text-white">
                Carlin Dash
              </div>
              <div className="mt-1 font-num text-[10px] tracking-[0.2em] text-slate-500">
                EQUITY TERMINAL
              </div>
            </div>
          </div>

          <div
            onMouseMove={handleCardMove}
            className="spotlight-card relative overflow-hidden rounded-[10px] border border-white/10 bg-[#0a0e16]/85 p-5 backdrop-blur-2xl"
            style={cardStyle}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent"
            />

            <div className="mb-5 flex items-center justify-between font-num text-[10px] tracking-[0.18em] text-slate-500">
              <span>MEMBER ACCESS</span>
              <span className="text-sky-400/80">INVITE ONLY</span>
            </div>

            <div className="relative mb-5 grid grid-cols-2 rounded-md border border-white/10 bg-black/35 p-0.5">
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-[4px] border border-white/10 bg-white/[0.07] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  mode === "register" ? "translate-x-full" : "translate-x-0"
                }`}
              />
              <button
                type="button"
                onClick={() => switchMode("login")}
                className={`relative z-10 h-8 rounded-[4px] font-num text-[11px] font-medium tracking-[0.12em] transition-colors cursor-pointer ${
                  mode === "login" ? "text-white" : "text-slate-500 hover:text-slate-300"
                }`}
              >
                SIGN IN
              </button>
              <button
                type="button"
                onClick={() => switchMode("register")}
                className={`relative z-10 h-8 rounded-[4px] font-num text-[11px] font-medium tracking-[0.12em] transition-colors cursor-pointer ${
                  mode === "register" ? "text-white" : "text-slate-500 hover:text-slate-300"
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
                    <User className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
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
                    <User className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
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
                  <Lock className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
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
                      <Lock className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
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
                      <span className="normal-case tracking-normal text-slate-600">
                        {needsBootstrap ? "(optional for first admin)" : "(required)"}
                      </span>
                    </label>
                    <div className="relative">
                      <KeyRound className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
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
                <div className="rounded-md border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {errorMessage}
                </div>
              )}

              <button
                type="submit"
                disabled={isPending}
                className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#2563eb] font-num text-[11px] font-semibold tracking-[0.14em] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_10px_28px_-12px_rgba(37,99,235,0.85)] transition-colors duration-200 hover:bg-[#1d4ed8] disabled:opacity-60"
              >
                {isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{mode === "login" ? "ENTER TERMINAL" : "CREATE ACCOUNT"}</span>
              </button>
            </form>

            <div className="mt-5 flex items-center justify-between border-t border-white/[0.07] pt-3.5 font-num text-[9px] tracking-[0.12em] text-slate-600">
              <span>RESEARCH USE ONLY</span>
              <span>NOT INVESTMENT ADVICE</span>
            </div>
          </div>
        </section>
      </main>

      {/* Bottom feature tape */}
      <footer className="relative z-10 h-9 shrink-0 overflow-hidden border-t border-white/[0.06] bg-black/30 backdrop-blur">
        <div className="login-tape-track flex h-full w-max items-center gap-8 pl-6 font-num text-[10px] tracking-[0.18em] text-slate-600">
          {[...TAPE_ITEMS, ...TAPE_ITEMS].map((item, i) => (
            <span
              key={`${item}-${i.toString()}`}
              className="inline-flex shrink-0 items-center gap-8 whitespace-nowrap"
            >
              <span>{item}</span>
              <span className="h-1 w-1 rounded-full bg-slate-700" />
            </span>
          ))}
        </div>
      </footer>
    </div>
  );
}
