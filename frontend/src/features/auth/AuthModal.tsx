import { useLoginMutation, useRegisterMutation } from "@/features/auth/api";
import { Loader2, Lock, User, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";

interface AuthModalProps {
  open: boolean;
  initialMode?: "login" | "register";
  onClose: () => void;
}

export function AuthModal({ open, initialMode = "login", onClose }: AuthModalProps) {
  const uid = useId();
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [account, setAccount] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const loginMutation = useLoginMutation();
  const registerMutation = useRegisterMutation();
  const { reset: resetLogin } = loginMutation;
  const { reset: resetRegister } = registerMutation;

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setLocalError(null);
    resetLogin();
    resetRegister();
  }, [open, initialMode, resetLogin, resetRegister]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isPending = loginMutation.isPending || registerMutation.isPending;
  const serverError =
    mode === "login" ? loginMutation.error?.message : registerMutation.error?.message;
  const errorMessage = localError || serverError || null;

  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setLocalError(null);
    resetLogin();
    resetRegister();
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
        onClose();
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
    try {
      await registerMutation.mutateAsync({
        username: cleanUser,
        password,
        invite_code: inviteCode.trim() || undefined,
      });
      onClose();
    } catch {
      // Error captured in mutation.error
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <button
        type="button"
        aria-label="关闭弹窗"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
      />

      <div className="relative z-10 w-full max-w-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-canvas)] p-0.5 border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => switchMode("login")}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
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
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                mode === "register"
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              注册
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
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
                  邀请码 <span className="text-[var(--text-muted)] font-normal">（选填）</span>
                </label>
                <input
                  id={`${uid}-invite`}
                  type="text"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="如有邀请码可填写"
                  className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-xs font-num uppercase text-[var(--text-primary)] placeholder:normal-case placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-brand)]"
                />
              </div>
            </>
          )}

          {errorMessage && (
            <div className="rounded-lg border border-[var(--down)]/30 bg-[var(--down-bg)] px-3 py-2 text-xs text-[var(--down)]">
              {errorMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={isPending}
            className="w-full h-9 rounded-lg bg-[var(--accent-brand)] text-white text-xs font-medium hover:opacity-90 disabled:opacity-60 transition-opacity flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{mode === "login" ? "登录" : "创建账号"}</span>
          </button>

          <p className="text-[11px] text-[var(--text-muted)] text-center pt-1">
            {mode === "login" ? "登录后可按个人账号同步自选股清单" : "首个注册账号将自动设为管理员"}
          </p>
        </form>
      </div>
    </div>
  );
}
