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
  return Array.from({ length: 72 }, (_, i) => {
    const open = price;
    const close = Math.max(52, open + (rand() - 0.465) * 6.5);
    const high = Math.max(open, close) + rand() * 3.2;
    const low = Math.min(open, close) - rand() * 3.2;
    price = close;
    return { i, open, close, high, low };
  });
})();

const HERO_Y = (p: number) => 320 - (p - 60) * 4.6;

function HeroCandles() {
  const chart = (
    <svg
      viewBox="0 0 1440 360"
      preserveAspectRatio="none"
      className="h-full w-1/2 shrink-0"
      role="presentation"
    >
      <defs>
        <linearGradient id="hero-candle-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0.25" />
        </linearGradient>
      </defs>
      {HERO_CANDLES.map((c) => {
        const up = c.close >= c.open;
        const color = up ? "#34d399" : "#fb7185";
        const bodyTop = HERO_Y(Math.max(c.open, c.close));
        const bodyH = Math.max(2, Math.abs(HERO_Y(c.open) - HERO_Y(c.close)));
        return (
          <g key={c.i} opacity={0.62}>
            <line
              x1={c.i * 20 + 10}
              x2={c.i * 20 + 10}
              y1={HERO_Y(c.high)}
              y2={HERO_Y(c.low)}
              stroke={color}
              strokeWidth="1.2"
            />
            <rect x={c.i * 20 + 5} y={bodyTop} width="10" height={bodyH} rx="1.5" fill={color} />
          </g>
        );
      })}
    </svg>
  );
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%] overflow-hidden"
      style={{
        maskImage: "linear-gradient(to bottom, transparent, rgba(0,0,0,0.9) 55%, #000)",
        WebkitMaskImage: "linear-gradient(to bottom, transparent, rgba(0,0,0,0.9) 55%, #000)",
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
  "h-10 w-full rounded-xl border border-white/10 bg-white/[0.045] pl-9 pr-3 text-[13px] text-slate-100 placeholder:text-slate-500 outline-none transition-all duration-200 focus:border-sky-400/60 focus:bg-white/[0.07] focus:ring-2 focus:ring-sky-400/15";

const labelCls = "mb-1.5 block text-[11px] font-medium tracking-wide text-slate-300";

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
        setLocalError("请输入账号和密码");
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
      setLocalError("用户名至少需要 2 个字符");
      return;
    }
    if (password.length < 6) {
      setLocalError("密码长度至少为 6 位");
      return;
    }
    if (password !== confirmPassword) {
      setLocalError("两次输入的密码不一致");
      return;
    }
    if (!needsBootstrap && !inviteCode.trim()) {
      setLocalError("本站为邀请制，请输入邀请码");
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

  const orbVars = {
    "--ambient-1": "56 132 255",
    "--ambient-2": "16 185 129",
    "--ambient-3": "129 140 248",
    "--ambient-opacity": "0.55",
  } as CSSProperties;

  return (
    <div
      className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#05070f] p-4 text-slate-100"
      style={{
        backgroundImage:
          "radial-gradient(60% 50% at 16% 10%, rgba(59,130,246,0.20), transparent 70%), radial-gradient(48% 42% at 86% 14%, rgba(16,185,129,0.13), transparent 70%), radial-gradient(60% 50% at 50% 104%, rgba(129,140,248,0.16), transparent 70%)",
      }}
    >
      {/* Coordinate grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(148,163,184,0.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.07) 1px, transparent 1px)",
          backgroundSize: "40px 40px",
          maskImage: "radial-gradient(75% 65% at 50% 40%, #000 20%, transparent 100%)",
          WebkitMaskImage: "radial-gradient(75% 65% at 50% 40%, #000 20%, transparent 100%)",
        }}
      />

      {/* Ambient glow orbs */}
      <div aria-hidden="true" className="ambient-mesh" style={orbVars}>
        <div className="ambient-blob ambient-blob-a login-orb" />
        <div className="ambient-blob ambient-blob-b login-orb" />
        <div className="ambient-blob ambient-blob-c" />
      </div>

      {/* Drifting K-line backdrop */}
      <HeroCandles />

      {/* Foreground */}
      <div className="relative z-10 w-full max-w-[400px]">
        <div className="mb-5 flex flex-col items-center gap-2 text-center">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={36} />
            <div className="text-left">
              <div className="text-[17px] font-semibold leading-tight tracking-tight text-white">
                Carlin Dash
              </div>
              <div className="font-num text-[10px] tracking-[0.18em] text-slate-400">
                EQUITY TERMINAL
              </div>
            </div>
          </div>
          <p className="max-w-[300px] text-xs leading-relaxed text-slate-400">
            美股行情 · 产业链 · 情绪与快讯，一屏完成盘前决策
          </p>
        </div>

        <div
          onMouseMove={handleCardMove}
          className="spotlight-card relative overflow-hidden rounded-2xl border border-white/12 bg-white/[0.055] p-6 backdrop-blur-2xl"
          style={
            {
              boxShadow: "0 32px 80px -28px rgba(0,0,0,0.85), inset 0 1px 0 rgba(255,255,255,0.16)",
              "--spotlight": "rgba(125,211,252,0.75)",
            } as CSSProperties
          }
        >
          {/* Top glass highlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"
          />

          <div className="mb-5 flex items-center justify-between font-num text-[10px] tracking-wider text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="relative flex h-1.5 w-1.5">
                <span className="session-pulse absolute inline-flex h-full w-full rounded-full bg-emerald-400 text-emerald-400" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
              </span>
              INVITE-ONLY · US EQUITIES
            </span>
            <span className="font-medium text-sky-300">REAL-TIME</span>
          </div>

          <div className="relative mb-5 grid grid-cols-2 rounded-xl border border-white/10 bg-white/[0.045] p-1">
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg border border-white/15 bg-white/[0.1] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                mode === "register" ? "translate-x-full" : "translate-x-0"
              }`}
            />
            <button
              type="button"
              onClick={() => switchMode("login")}
              className={`relative z-10 rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                mode === "login" ? "text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              登录
            </button>
            <button
              type="button"
              onClick={() => switchMode("register")}
              className={`relative z-10 rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                mode === "register" ? "text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              邀请码注册
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === "login" ? (
              <div>
                <label htmlFor={`${uid}-account`} className={labelCls}>
                  用户名或邮箱
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id={`${uid}-account`}
                    type="text"
                    autoComplete="username"
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                    placeholder="输入用户名..."
                    className={inputCls}
                  />
                </div>
              </div>
            ) : (
              <div>
                <label htmlFor={`${uid}-username`} className={labelCls}>
                  用户名
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id={`${uid}-username`}
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="2-32 位字母/数字/中文"
                    className={inputCls}
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor={`${uid}-password`} className={labelCls}>
                密码
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id={`${uid}-password`}
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "login" ? "输入密码..." : "至少 6 位密码"}
                  className={inputCls}
                />
              </div>
            </div>

            {mode === "register" && (
              <>
                <div>
                  <label htmlFor={`${uid}-confirm`} className={labelCls}>
                    确认密码
                  </label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      id={`${uid}-confirm`}
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="再次输入密码"
                      className={inputCls}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor={`${uid}-invite`} className={labelCls}>
                    邀请码{" "}
                    <span className="font-normal text-slate-400">
                      {needsBootstrap ? "（首个管理员免填）" : "（必填）"}
                    </span>
                  </label>
                  <div className="relative">
                    <KeyRound className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      id={`${uid}-invite`}
                      type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder={needsBootstrap ? "可留空" : "输入管理员发放的邀请码"}
                      className={`${inputCls} font-num uppercase placeholder:normal-case`}
                    />
                  </div>
                </div>
              </>
            )}

            {errorMessage && (
              <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {errorMessage}
              </div>
            )}

            <button
              type="submit"
              disabled={isPending}
              className="mt-1 flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-500 text-[13px] font-medium text-white shadow-[0_12px_32px_-12px_rgba(56,189,248,0.7)] transition-all duration-200 hover:from-sky-400 hover:to-indigo-400 disabled:opacity-60"
            >
              {isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{mode === "login" ? "进入终端" : "注册并进入"}</span>
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between border-t border-white/8 pt-3 font-num text-[10px] text-slate-500">
            <span>公开市场数据 · 仅供研究</span>
            <span>NOT INVESTMENT ADVICE</span>
          </div>
        </div>
      </div>
    </div>
  );
}
