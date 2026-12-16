import {
  useAdminUsers,
  useDeleteAdminUser,
  useToggleAdminUser,
  useUpdateAdminUserRole,
} from "@/features/admin/api";
import { useAuthMe } from "@/features/auth/api";
import { formatTimestampInTz } from "@/shared/lib/format";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { Badge, Button, SearchInput, Skeleton, SurfaceCard } from "@/shared/ui";
import { RefreshCw, Shield, Trash2, UserCheck, UserX, Users } from "lucide-react";
import { useMemo, useState } from "react";

export function UsersPage() {
  const timezone = usePreferencesStore((s) => s.timezone);
  const { data: authMe } = useAuthMe();
  const { data: users, isLoading, isError, refetch, isFetching } = useAdminUsers();
  const updateRole = useUpdateAdminUserRole();
  const toggleUser = useToggleAdminUser();
  const deleteUser = useDeleteAdminUser();

  const [query, setQuery] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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
            <Skeleton key={`user-kpi-sk-${i.toString()}`} className="h-20 rounded-xl" />
          ))}
        </div>
        <SurfaceCard className="space-y-3">
          <Skeleton className="h-8 w-64" />
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={`user-row-sk-${i.toString()}`} className="h-12 w-full rounded-lg" />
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
          仅超级管理员可见 · 管理已注册成员、角色权限、账号启停与来源邀请码
        </p>
        <Button size="sm" variant="secondary" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
          <span>刷新列表</span>
        </Button>
      </section>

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

        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-canvas)]/70 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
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
                      <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">
                        <div className="flex items-center gap-1.5">
                          <span>{u.username}</span>
                          {isSelf && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[10px] text-[var(--text-muted)]">
                              当前账号
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge tone={isAdmin ? "brand" : "neutral"}>
                          {isAdmin ? "超级管理员" : "普通成员"}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge tone={u.disabled ? "down" : "up"}>
                          {u.disabled ? "已停用" : "正常"}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 font-num text-[var(--text-secondary)]">
                        {u.invite_code ? (
                          <code className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px]">
                            {u.invite_code}
                          </code>
                        ) : (
                          <span className="text-[var(--text-muted)]">首号初始化</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-num text-[var(--text-secondary)]">
                        {u.watchlist_count}
                      </td>
                      <td className="py-2.5 px-3 font-num text-[11px] text-[var(--text-muted)]">
                        {formatTimestampInTz(u.created_at, timezone)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {isSelf ? (
                          <span className="text-[11px] text-[var(--text-muted)]">—</span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={updateRole.isPending}
                              onClick={() =>
                                updateRole.mutate({
                                  userId: u.id,
                                  role: isAdmin ? "member" : "admin",
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                              title={isAdmin ? "降为普通成员" : "设为超级管理员"}
                            >
                              <Shield className="w-3 h-3" />
                              <span>{isAdmin ? "降为成员" : "设为超管"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={toggleUser.isPending}
                              onClick={() => toggleUser.mutate(u.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {u.disabled ? (
                                <>
                                  <UserCheck className="w-3 h-3 text-[var(--up)]" />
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
                                className="px-2 py-1 rounded bg-[var(--down)] text-white text-[11px] font-medium hover:opacity-90 cursor-pointer"
                              >
                                确认删除
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(u.id)}
                                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--down)] hover:bg-[var(--bg-hover)] cursor-pointer"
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
