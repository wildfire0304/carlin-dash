import { useLoginMutation, useRegisterMutation } from "@/features/auth/api";
import { BrandLogo } from "@/shared/components/BrandLogo";
import { KeyRound, Loader2, Lock, User } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

interface AuthGatePageProps {
  needsBootstrap?: boolean;
}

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

  return (
    <div
      className="min-h-dvh flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] p-4"
      style={{
        backgroundImage:
          "linear-gradient(to right, rgba(148,163,184,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.06) 1px, transparent 1px)",
        backgroundSize: "32px 32px",
      }}
    >
      <div className="w-full max-w-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 font-num text-[10px] tracking-wider text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
            INVITE-ONLY · US EQUITIES
          </span>
          <span className="text-[#1D4ED8] dark:text-[#60A5FA] font-medium">REAL-TIME</span>
        </div>

        <div className="p-6">
          <div className="flex items-center gap-3 pb-4 border-b border-[var(--border-subtle)]">
            <BrandLogo size={34} />
            <div>
              <h1 className="text-[15px] font-semibold tracking-tight leading-tight">
                Carlin Dash
              </h1>
              <p className="font-num text-[10px] tracking-wider text-[var(--text-muted)] mt-0.5">
                EQUITY TERMINAL
              </p>
            </div>
          </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-[var(--bg-canvas)] p-1 border border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === "login"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            登录
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
            className={`py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === "register"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            邀请码注册
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode === "login" ? (
            <div>
              <label
                htmlFor={`${uid}-account`}
                className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
              >
                用户名或邮箱
              </label>
              <div className="relative">
                <User className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id={`${uid}-account`}
                  type="text"
                  autoComplete="username"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  placeholder="输入用户名..."
                  className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-brand)]"
                />
              </div>
            </div>
          ) : (
            <div>
              <label
                htmlFor={`${uid}-username`}
                className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
              >
                用户名
              </label>
              <div className="relative">
                <User className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id={`${uid}-username`}
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="2-32 位字母/数字/中文"
                  className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-brand)]"
                />
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor={`${uid}-password`}
              className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
            >
              密码
            </label>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                id={`${uid}-password`}
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "login" ? "输入密码..." : "至少 6 位密码"}
                className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-brand)]"
              />
            </div>
          </div>

          {mode === "register" && (
            <>
              <div>
                <label
                  htmlFor={`${uid}-confirm`}
                  className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                >
                  确认密码
                </label>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    id={`${uid}-confirm`}
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="再次输入密码"
                    className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-brand)]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor={`${uid}-invite`}
                  className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                >
                  邀请码{" "}
                  <span className="text-[var(--text-muted)] font-normal">
                    {needsBootstrap ? "（首个管理员免填）" : "（必填）"}
                  </span>
                </label>
                <div className="relative">
                  <KeyRound className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    id={`${uid}-invite`}
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder={needsBootstrap ? "可留空" : "输入管理员发放的邀请码"}
                    className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-8 pr-3 text-xs font-num uppercase text-[var(--text-primary)] placeholder:normal-case placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-brand)]"
                  />
                </div>
              </div>
            </>
          )}

          {errorMessage && (
            <div className="rounded-lg border border-[var(--status-danger)]/30 bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger)]">
              {errorMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={isPending}
            className="w-full h-9 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{mode === "login" ? "进入终端" : "注册并进入"}</span>
          </button>
        </form>
        </div>
      </div>
    </div>
  );
}
