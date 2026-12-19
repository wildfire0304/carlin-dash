import {
  useAdminInvites,
  useAdminUsers,
  useCreateAdminInvite,
  useDeleteAdminInvite,
  useDeleteAdminUser,
  useToggleAdminInvite,
  useToggleAdminUser,
  useUpdateAdminUserRole,
} from "@/features/admin/api";
import { useAuthMe } from "@/features/auth/api";
import { formatTimestampInTz } from "@/shared/lib/format";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { Badge, Button, SearchInput, Skeleton, SurfaceCard } from "@/shared/ui";
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";

export function UsersPage() {
  const timezone = usePreferencesStore((s) => s.timezone);
  const { data: authMe } = useAuthMe();
  const { data: users, isLoading, isError, refetch, isFetching } = useAdminUsers();
  const updateRole = useUpdateAdminUserRole();
  const toggleUser = useToggleAdminUser();
  const deleteUser = useDeleteAdminUser();
  const { data: invites } = useAdminInvites();
  const createInvite = useCreateAdminInvite();
  const toggleInvite = useToggleAdminInvite();
  const deleteInvite = useDeleteAdminInvite();

  const [query, setQuery] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [inviteNote, setInviteNote] = useState("");
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const filteredUsers = useMemo(() => {
    const list = users ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        (u.invite_code ?? "").toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q),
    );
  }, [users, query]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton
              key={`user-kpi-sk-${i.toString()}`}
              className="h-20 rounded-[var(--radius-card)]"
            />
          ))}
        </div>
        <SurfaceCard className="space-y-3">
          <Skeleton className="h-8 w-64" />
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton
              key={`user-row-sk-${i.toString()}`}
              className="h-12 w-full rounded-[var(--radius-control)]"
            />
          ))}
        </SurfaceCard>
      </div>
    );
  }

  if (isError || !users) {
    return (
      <SurfaceCard className="py-10 text-center space-y-3">
        <div className="text-xs text-[var(--status-danger)]">
          用户列表加载失败，请确认当前账号拥有超级管理员权限。
        </div>
        <Button size="sm" onClick={() => refetch()}>
          重试
        </Button>
      </SurfaceCard>
    );
  }

  const totalCount = users.length;
  const adminCount = users.filter((u) => u.role === "admin").length;
  const memberCount = users.filter((u) => u.role !== "admin").length;
  const disabledCount = users.filter((u) => u.disabled).length;
  const currentUserId = authMe?.user?.id;

  return (
    <div className="space-y-4">
      <section className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--text-muted)]">
          仅超级管理员可见 · 邀请码发放与治理 · 成员权限、启停与自选统计
        </p>
        <Button size="sm" variant="secondary" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
          <span>刷新列表</span>
        </Button>
      </section>

      <SurfaceCard className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[var(--accent-brand)]" strokeWidth={1.75} />
            <div>
              <h2 className="text-sm font-semibold">邀请码发放与管理</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                新用户注册必须输入有效邀请码；可按使用次数生成并随时停用
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={inviteNote}
              onChange={(e) => setInviteNote(e.target.value)}
              placeholder="备注（如：给某位好友）"
              className="h-8 w-44 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-brand)]"
            />
            <div className="inline-flex h-8 items-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
              {[1, 3, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setInviteMaxUses(n)}
                  className={`h-full px-2 rounded-[var(--radius-pill)] text-xs font-num transition-colors cursor-pointer ${
                    inviteMaxUses === n
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium border border-[var(--border-subtle)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent"
                  }`}
                >
                  {n}次
                </button>
              ))}
            </div>
            <Button
              size="sm"
              disabled={createInvite.isPending}
              onClick={() => {
                createInvite.mutate(
                  { note: inviteNote.trim(), max_uses: inviteMaxUses },
                  { onSuccess: () => setInviteNote("") },
                );
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>生成邀请码</span>
            </Button>
          </div>
        </div>

        <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-control)] border border-[var(--border-subtle)] overflow-hidden">
          {!invites || invites.length === 0 ? (
            <div className="px-3 py-4 text-xs text-[var(--text-muted)] text-center">
              暂无邀请码，点击右上角「生成邀请码」即可发放给其他人注册。
            </div>
          ) : (
            invites.map((inv) => {
              const exhausted = inv.used_count >= inv.max_uses;
              const isValid = inv.active && !exhausted;
              return (
                <div
                  key={inv.code}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--bg-canvas)] text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <code className="font-num font-semibold tracking-wide text-[var(--text-primary)] bg-[var(--bg-surface)] px-2 py-0.5 rounded border border-[var(--border-subtle)]">
                      {inv.code}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(inv.code);
                        setCopiedCode(inv.code);
                        window.setTimeout(() => setCopiedCode(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      title="复制邀请码"
                    >
                      {copiedCode === inv.code ? (
                        <>
                          <Check className="w-3 h-3 text-[var(--status-ok)]" />
                          <span className="text-[var(--status-ok)]">已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>复制</span>
                        </>
                      )}
                    </button>
                    {inv.note && (
                      <span className="text-[var(--text-muted)] truncate max-w-[180px]">
                        {inv.note}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="font-num text-[11px] text-[var(--text-secondary)]">
                      {inv.used_count} / {inv.max_uses} 次
                    </span>
                    <Badge tone={isValid ? "ok" : "neutral"}>
                      {!inv.active ? "已停用" : exhausted ? "已用完" : "有效"}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => toggleInvite.mutate(inv.code)}
                      className="px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {inv.active ? "停用" : "启用"}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteInvite.mutate(inv.code)}
                      className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      title="删除"
                      aria-label={`删除邀请码 ${inv.code}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </SurfaceCard>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">已注册用户</div>
          <div className="text-base font-semibold font-num text-[var(--text-primary)]">
            {totalCount}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">全站有效与停用账号</div>
        </SurfaceCard>
        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">超级管理员</div>
          <div className="text-base font-semibold font-num text-[var(--accent-brand)]">
            {adminCount}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">拥有系统与发码权限</div>
        </SurfaceCard>
        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">普通成员</div>
          <div className="text-base font-semibold font-num text-[var(--text-primary)]">
            {memberCount}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">通过邀请码注册</div>
        </SurfaceCard>
        <SurfaceCard padding="sm" className="space-y-1">
          <div className="text-[11px] text-[var(--text-muted)]">已停用账号</div>
          <div className="text-base font-semibold font-num text-[var(--text-primary)]">
            {disabledCount}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">禁止登录与续期</div>
        </SurfaceCard>
      </div>

      <SurfaceCard className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--accent-brand)]" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold">用户清单（{filteredUsers.length}）</h2>
          </div>
          <div className="w-60">
            <SearchInput value={query} onChange={setQuery} placeholder="搜索用户名 / 邀请码..." />
          </div>
        </div>

        <div className="overflow-x-auto rounded-[var(--radius-control)] border border-[var(--border-subtle)]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-canvas)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-2.5 px-3 font-medium">用户名</th>
                <th className="py-2.5 px-3 font-medium">角色</th>
                <th className="py-2.5 px-3 font-medium">状态</th>
                <th className="py-2.5 px-3 font-medium">来源邀请码</th>
                <th className="py-2.5 px-3 font-medium text-right">自选数</th>
                <th className="py-2.5 px-3 font-medium">注册时间</th>
                <th className="py-2.5 px-3 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-xs text-[var(--text-muted)]">
                    未找到匹配的用户
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isSelf = u.id === currentUserId;
                  const isAdmin = u.role === "admin";
                  const confirming = confirmDeleteId === u.id;
                  return (
                    <tr key={u.id} className="hover:bg-[var(--bg-hover)]/40 transition-colors">
                      <td className="py-2.5 px-3 font-medium text-[var(--text-primary)] whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{u.username}</span>
                          {isSelf && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[10px] text-[var(--text-muted)] whitespace-nowrap">
                              当前账号
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <Badge tone={isAdmin ? "brand" : "neutral"}>
                          {isAdmin ? "超级管理员" : "普通成员"}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <Badge tone={u.disabled ? "danger" : "ok"}>
                          {u.disabled ? "已停用" : "正常"}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 font-num text-[var(--text-secondary)] whitespace-nowrap">
                        {u.invite_code ? (
                          <code className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px] whitespace-nowrap">
                            {u.invite_code}
                          </code>
                        ) : (
                          <span className="text-[var(--text-muted)]">首号初始化</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-num text-[var(--text-secondary)] whitespace-nowrap">
                        {u.watchlist_count}
                      </td>
                      <td className="py-2.5 px-3 font-num text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        {formatTimestampInTz(u.created_at, timezone)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {isSelf ? (
                          <span className="text-[11px] text-[var(--text-muted)]">—</span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              disabled={updateRole.isPending}
                              onClick={() =>
                                updateRole.mutate({
                                  userId: u.id,
                                  role: isAdmin ? "member" : "admin",
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                              title={isAdmin ? "降为普通成员" : "设为超级管理员"}
                            >
                              <Shield className="w-3 h-3" />
                              <span>{isAdmin ? "降为成员" : "设为超管"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={toggleUser.isPending}
                              onClick={() => toggleUser.mutate(u.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                            >
                              {u.disabled ? (
                                <>
                                  <UserCheck className="w-3 h-3 text-[var(--status-ok)]" />
                                  <span>启用</span>
                                </>
                              ) : (
                                <>
                                  <UserX className="w-3 h-3" />
                                  <span>停用</span>
                                </>
                              )}
                            </button>
                            {confirming ? (
                              <button
                                type="button"
                                disabled={deleteUser.isPending}
                                onClick={() => {
                                  deleteUser.mutate(u.id, {
                                    onSuccess: () => setConfirmDeleteId(null),
                                  });
                                }}
                                className="px-2 py-1 rounded bg-[var(--status-danger)] text-white text-[11px] font-medium hover:opacity-90 cursor-pointer"
                              >
                                确认删除
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(u.id)}
                                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
                                title="删除账号"
                                aria-label={`删除用户 ${u.username}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </SurfaceCard>
    </div>
  );
}
