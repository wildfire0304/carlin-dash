import { useAuthMe, useLogoutMutation } from "@/features/auth/api";
import { useDashboardOverview, useLiveBenchmarks } from "@/features/dashboard/api";
import { useSymbolSearch } from "@/features/watchlist/api";
import { AmbientBackground } from "@/shared/components/AmbientBackground";
import { BrandLogo } from "@/shared/components/BrandLogo";
import { MarketSessionRail } from "@/shared/components/MarketSessionBar";
import { RollingNumber } from "@/shared/components/RollingNumber";
import { formatPrice, formatSignedPct } from "@/shared/lib/format";
import { type TimezoneMode, usePreferencesStore } from "@/shared/stores/preferences";
import {
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Flame,
  Globe,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Radio,
  Search,
  ShieldCheck,
  Star,
  Sun,
  User,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";

interface NavItem {
  to: string;
  label: string;
  shortDesc: string;
  icon: typeof LayoutDashboard;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: "市场与结构",
    items: [
      { to: "/", label: "市场总览", shortDesc: "大盘 · 恐慌 · 四因子情绪", icon: LayoutDashboard },
      {
        to: "/sectors",
        label: "板块与热力图",
        shortDesc: "赛道回撤 · 轮动 · Treemap",
        icon: Layers,
      },
    ],
  },
  {
    title: "事件与筹码",
    items: [
      {
        to: "/calendar",
        label: "日历与归档",
        shortDesc: "财报月历 · 宏观 · 背离库",
        icon: Calendar,
      },
      { to: "/chips", label: "筹码与内部人", shortDesc: "Form 4 · 做空 · 13F 变化", icon: Flame },
      { to: "/wire", label: "实时快讯与告警", shortDesc: "去噪快讯 · 8-K 公告推送", icon: Radio },
    ],
  },
  {
    title: "研究工具",
    items: [
      {
        to: "/tools",
        label: "点位与选股",
        shortDesc: "全池点位 · 技术指标 · 战术筛选",
        icon: Wrench,
      },
      {
        to: "/watchlist",
        label: "我的自选",
        shortDesc: "个人盯盘 · 财报静默期 · 均线位置",
        icon: Star,
      },
      {
        to: "/glossary",
        label: "术语学习",
        shortDesc: "1433 条大白话 · PA/ICT · 闪卡",
        icon: BookOpen,
      },
      {
        to: "/admin",
        label: "数据管理",
        shortDesc: "数据状态 · 保留策略 · 配置备份",
        icon: ShieldCheck,
      },
    ],
  },
  {
    title: "系统管理",
    items: [
      {
        to: "/admin/users",
        label: "用户与邀请",
        shortDesc: "邀请码发放 · 成员权限 · 启停",
        icon: Users,
      },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

const TIMEZONE_OPTIONS: { value: TimezoneMode; label: string; sub: string }[] = [
  { value: "auto", label: "本地自动", sub: "系统时区" },
  { value: "America/New_York", label: "美东 ET", sub: "UTC-5 / -4" },
  { value: "America/Los_Angeles", label: "美西 PT", sub: "UTC-8 / -7" },
  { value: "Asia/Shanghai", label: "北京 CST", sub: "UTC+8" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const {
    theme,
    colorScheme,
    timezone,
    sidebarCollapsed,
    setTheme,
    setColorScheme,
    setTimezone,
    toggleSidebar,
  } = usePreferencesStore();

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [tzMenuOpen, setTzMenuOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const { data: authMe } = useAuthMe();
  const logoutMutation = useLogoutMutation();
  const isAdmin = authMe?.user?.role === "admin";
  const { data: cmdSymbolMatches } = useSymbolSearch(cmdOpen ? cmdQuery : "");
  const cmdInputRef = useRef<HTMLInputElement>(null);
  const tzMenuRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { data: overview } = useDashboardOverview();
  const { data: liveBenchmarks } = useLiveBenchmarks();

  const headerTickers = ["^GSPC", "^NDX", "^RUI", "^VIX"].map((sym) => {
    const found = overview?.benchmarks.find((b) => b.symbol === sym);
    const live = liveBenchmarks?.items?.[sym];
    const short = sym.replace("^", "").replace("GSPC", "SPX");
    const priceVal = live?.price ?? found?.price;
    const chgVal = live?.change_pct ?? found?.change_pct ?? null;
    return {
      short,
      rawPrice: priceVal,
      price: priceVal !== undefined ? formatPrice(priceVal) : "—",
      changePct: chgVal,
      proxyChg: live?.proxy_change_pct ?? null,
      proxyLabel: live?.proxy_label ?? null,
    };
  });

  const headerKey = headerTickers.map((t) => `${t.short}:${t.rawPrice ?? ""}`).join("|");
  const prevPricesRef = useRef<Record<string, number>>({});
  const [priceFlashes, setPriceFlashes] = useState<Record<string, "up" | "down">>({});

  useEffect(() => {
    if (!headerKey) return;
    const nextFlashes: Record<string, "up" | "down"> = {};
    for (const part of headerKey.split("|")) {
      const sep = part.indexOf(":");
      if (sep <= 0) continue;
      const short = part.slice(0, sep);
      const rawStr = part.slice(sep + 1);
      if (!rawStr) continue;
      const rawPrice = Number(rawStr);
      if (!Number.isFinite(rawPrice)) continue;
      const prev = prevPricesRef.current[short];
      if (prev !== undefined && prev !== rawPrice) {
        nextFlashes[short] = rawPrice > prev ? "up" : "down";
      }
      prevPricesRef.current[short] = rawPrice;
    }
    if (Object.keys(nextFlashes).length === 0) return;
    setPriceFlashes(nextFlashes);
    const timer = window.setTimeout(() => setPriceFlashes({}), 700);
    return () => window.clearTimeout(timer);
  }, [headerKey]);

  // /stock/:symbol is a second-level page reached from 点位与选股, so it must
  // inherit that nav context instead of falling back to 市场总览.
  const isStockDetail = location.pathname.startsWith("/stock/");
  const stockSymbolFromPath = isStockDetail
    ? decodeURIComponent(
        location.pathname.slice("/stock/".length).split("/")[0] ?? "",
      ).toUpperCase()
    : "";
  const currentNav = isStockDetail
    ? {
        to: location.pathname,
        label: stockSymbolFromPath ? `个股详情 · ${stockSymbolFromPath}` : "个股详情",
        shortDesc: "盘面、财报三表、筹码与快讯",
      }
    : ([...ALL_NAV_ITEMS]
        .sort((a, b) => b.to.length - a.to.length)
        .find((item) =>
          item.to === "/" ? location.pathname === "/" : location.pathname.startsWith(item.to),
        ) ?? ALL_NAV_ITEMS[0]);

  const currentTz = TIMEZONE_OPTIONS.find((opt) => opt.value === timezone) ?? TIMEZONE_OPTIONS[0];

  // Focus command palette input when opened
  useEffect(() => {
    if (cmdOpen) {
      cmdInputRef.current?.focus();
    }
  }, [cmdOpen]);

  // Close custom timezone menu when clicking outside
  useEffect(() => {
    if (!tzMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (tzMenuRef.current && !tzMenuRef.current.contains(e.target as Node)) {
        setTzMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [tzMenuOpen]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((open) => !open);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
        setMobileDrawerOpen(false);
        setTzMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const trimmedCmd = cmdQuery.trim();
  const upperCmd = trimmedCmd.toUpperCase();
  const isDirectTicker = /^[A-Z]{1,5}([.-][A-Z])?$/.test(upperCmd);
  const symbolResults = cmdSymbolMatches ?? [];
  const hasExactSymbol = symbolResults.some((s) => s.symbol === upperCmd);

  const visibleNavGroups = NAV_GROUPS.filter((g) => isAdmin || g.title !== "系统管理");
  const visibleNavItems = visibleNavGroups.flatMap((g) => g.items);

  const filteredItems = visibleNavItems.filter(
    (item) =>
      item.label.toLowerCase().includes(trimmedCmd.toLowerCase()) ||
      item.shortDesc.toLowerCase().includes(trimmedCmd.toLowerCase()),
  );

  const jumpTo = (to: string) => {
    navigate(to);
    setCmdOpen(false);
    setCmdQuery("");
  };

  const renderNavGroups = (collapsed: boolean) => (
    <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
      {visibleNavGroups.map((group, idx) => (
        <div key={group.title}>
          {collapsed ? (
            idx > 0 && <div className="mx-auto my-2 h-px w-5 bg-[var(--border-subtle)]" />
          ) : (
            <div className="px-2.5 mb-1.5 text-[10px] font-semibold tracking-[0.08em] text-[var(--text-muted)] uppercase">
              {group.title}
            </div>
          )}
          <div className="space-y-0.5">
            {group.items.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === "/" || to === "/admin"}
                onClick={() => setMobileDrawerOpen(false)}
                title={collapsed ? label : undefined}
                className={({ isActive }) =>
                  `relative group flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--radius-control)] border-[1.5px] text-[13px] transition-all ${
                    isActive
                      ? "bg-[var(--inverse-bg)] text-[var(--inverse-ink)] border-[var(--border-frame)] shadow-[var(--shadow-control)] font-bold"
                      : "border-transparent text-[var(--text-secondary)] font-semibold hover:bg-[var(--bg-hover)] hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                  } ${collapsed ? "justify-center px-0" : ""}`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={isActive ? 2.25 : 1.75} />
                    {!collapsed && <span className="truncate">{label}</span>}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  const renderMobileFooter = () => {
    const isCn = colorScheme === "cn";
    const tzIndex = TIMEZONE_OPTIONS.findIndex((opt) => opt.value === timezone);
    const cycleTimezone = () => {
      const next = TIMEZONE_OPTIONS[(tzIndex + 1) % TIMEZONE_OPTIONS.length];
      setTimezone(next.value);
    };
    return (
      <div className="mt-auto space-y-1.5 border-t border-[var(--border-subtle)] p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
          >
            {theme === "dark" ? (
              <Sun className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
            ) : (
              <Moon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
            )}
            <span>{theme === "dark" ? "亮色模式" : "暗色模式"}</span>
          </button>
          <button
            type="button"
            onClick={() => setColorScheme(isCn ? "us" : "cn")}
            className="flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
          >
            <span className="inline-flex shrink-0 items-center gap-0.5">
              <span className={`h-2 w-2 rounded-full ${isCn ? "bg-rose-500" : "bg-emerald-500"}`} />
              <span className={`h-2 w-2 rounded-full ${isCn ? "bg-emerald-500" : "bg-rose-500"}`} />
            </span>
            <span>{isCn ? "红涨绿跌" : "绿涨红跌"}</span>
          </button>
        </div>
        <button
          type="button"
          onClick={cycleTimezone}
          className="flex h-9 w-full items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
        >
          <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
          <span className="text-[var(--text-primary)]">{currentTz.label}</span>
          <span className="ml-auto font-num text-[10px] text-[var(--text-muted)]">
            {currentTz.sub} · 点击切换
          </span>
        </button>
        {authMe?.authenticated && authMe.user && (
          <div className="flex h-10 items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5">
            <span className="flex min-w-0 items-center gap-2 text-xs">
              <User
                className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]"
                strokeWidth={1.75}
              />
              <span className="truncate font-medium text-[var(--text-primary)]">
                {authMe.user.username}
              </span>
              {isAdmin && (
                <span className="shrink-0 rounded bg-[var(--accent-brand)]/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--accent-brand)]">
                  超管
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => logoutMutation.mutate()}
              disabled={logoutMutation.isPending}
              className="flex shrink-0 items-center gap-1 rounded-[var(--radius-pill)] px-2 py-1.5 text-[11px] text-[var(--text-muted)] active:bg-[var(--bg-hover)]"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
              退出
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderFooterControls = (collapsed: boolean) => {
    const isCn = colorScheme === "cn";
    return (
      <div className="p-2.5 border-t border-[var(--border-subtle)] flex flex-col items-center gap-1">
        {!collapsed ? (
          <>
            <button
              type="button"
              onClick={() => setColorScheme(isCn ? "us" : "cn")}
              className="w-full h-8 px-2.5 rounded-[var(--radius-control)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-between whitespace-nowrap overflow-hidden cursor-pointer"
            >
              <span className="flex items-center gap-2 shrink-0">
                <span className="inline-flex items-center gap-0.5">
                  <span
                    className={`h-2 w-2 rounded-full ${isCn ? "bg-rose-500" : "bg-emerald-500"}`}
                  />
                  <span
                    className={`h-2 w-2 rounded-full ${isCn ? "bg-emerald-500" : "bg-rose-500"}`}
                  />
                </span>
                <span>涨跌配色</span>
              </span>
              <span className="font-num text-[11px] font-medium text-[var(--text-primary)] shrink-0">
                {isCn ? "红涨绿跌" : "绿涨红跌"}
              </span>
            </button>
            <button
              type="button"
              onClick={toggleSidebar}
              className="w-full h-8 px-2.5 rounded-[var(--radius-control)] text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-between whitespace-nowrap overflow-hidden cursor-pointer"
              aria-label="收起侧边栏"
            >
              <span>收起侧边栏</span>
              <ChevronsLeft className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setColorScheme(isCn ? "us" : "cn")}
              title={isCn ? "红涨绿跌（点击切换）" : "绿涨红跌（点击切换）"}
              className="w-9 h-8 rounded-[var(--radius-control)] flex items-center justify-center gap-1 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <span className={`h-2 w-2 rounded-full ${isCn ? "bg-rose-500" : "bg-emerald-500"}`} />
              <span className={`h-2 w-2 rounded-full ${isCn ? "bg-emerald-500" : "bg-rose-500"}`} />
            </button>
            <button
              type="button"
              onClick={toggleSidebar}
              className="w-9 h-8 rounded-[var(--radius-control)] flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              aria-label="展开侧边栏"
              title="展开侧边栏"
            >
              <ChevronsRight className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="relative min-h-dvh flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <AmbientBackground />
      {/* Desktop PC-First Sidebar */}
      <aside
        className={`relative z-10 hidden lg:flex flex-col shrink-0 sticky top-0 h-dvh border-r border-[var(--border-strong)] bg-[var(--bg-sidebar)] transition-[width] duration-200 ${
          sidebarCollapsed ? "w-16" : "w-56"
        }`}
      >
        {/* Brand Header (consistent in both expanded & collapsed states) */}
        <div
          className={`h-14 flex items-center border-b border-[var(--border-subtle)] ${
            sidebarCollapsed ? "justify-center px-2" : "px-3.5"
          }`}
        >
          <NavLink
            to="/"
            className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? "justify-center" : ""}`}
            title={sidebarCollapsed ? "Carlin Dash" : undefined}
          >
            <BrandLogo size={28} />
            {!sidebarCollapsed && (
              <div className="truncate">
                <div className="font-semibold tracking-tight text-sm leading-tight">
                  Carlin Dash
                </div>
                <div className="text-[10px] text-[var(--text-muted)] tracking-wide">
                  EQUITY TERMINAL
                </div>
              </div>
            )}
          </NavLink>
        </div>

        {/* Cmd+K Search Trigger */}
        <div className="px-2.5 pt-3">
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-control)] text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-frame)] hover:text-[var(--text-primary)] hover:-translate-x-px hover:-translate-y-px active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-all ${
              sidebarCollapsed ? "justify-center" : "justify-between"
            }`}
            title="快速跳转 (Cmd+K)"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              {!sidebarCollapsed && <span>搜索标的 / 目录...</span>}
            </span>
            {!sidebarCollapsed && (
              <kbd className="font-num text-[10px] font-bold px-1.5 py-0.5 rounded-[var(--radius-pill)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]">
                ⌘K
              </kbd>
            )}
          </button>
        </div>

        {renderNavGroups(sidebarCollapsed)}
        {renderFooterControls(sidebarCollapsed)}
      </aside>

      {/* Mobile / Tablet Slide-Out Left Drawer (Unified with PC Sidebar) */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="关闭导航菜单"
            onClick={() => setMobileDrawerOpen(false)}
            className="fixed inset-0 bg-black/60"
          />
          <aside className="relative z-10 w-[80vw] max-w-[300px] h-full flex flex-col bg-[var(--bg-surface)] border-r border-[var(--border-strong)] shadow-[var(--shadow-card)] pt-[env(safe-area-inset-top)]">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--border-subtle)]">
              <NavLink
                to="/"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex items-center gap-2.5"
              >
                <BrandLogo size={28} />
                <span className="font-semibold text-sm tracking-tight">Carlin Dash</span>
              </NavLink>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="p-1.5 rounded-[var(--radius-control)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                aria-label="关闭"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
            {renderNavGroups(false)}
            {renderMobileFooter()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        {/* Unified Top Header Bar */}
        <header className="app-header relative h-[calc(3rem_+_env(safe-area-inset-top))] lg:h-14 pt-[env(safe-area-inset-top)] lg:pt-0 px-3 lg:px-6 flex items-center justify-between gap-2 lg:gap-4 border-b border-[var(--border-strong)] sticky top-0 z-20">
          <div className="flex items-center gap-1.5 lg:gap-2.5 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden -ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] active:bg-[var(--bg-hover)]"
              aria-label="打开导航目录"
            >
              <Menu className="w-5 h-5" strokeWidth={1.75} />
            </button>
            <NavLink to="/" className="lg:hidden shrink-0" aria-label="Carlin Dash">
              <BrandLogo size={24} />
            </NavLink>
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-bold text-sm tracking-tight whitespace-nowrap shrink-0">
                {currentNav.label}
              </span>
              <span className="hidden 2xl:inline text-xs text-[var(--text-muted)] truncate">
                · {currentNav.shortDesc}
              </span>
            </div>
          </div>

          {/* Right Controls: Ticker Strip + Custom Timezone Dropdown + Theme Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden xl:flex items-center gap-3 px-2.5 py-1 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[11px] font-num">
              {headerTickers.map((t) => {
                const flash = priceFlashes[t.short];
                const flashCls =
                  flash === "up"
                    ? "animate-price-up"
                    : flash === "down"
                      ? "animate-price-down"
                      : "";
                return (
                  <span
                    key={t.short}
                    className={`${t.short === "RUI" ? "hidden 2xl:inline-flex" : "inline-flex"} items-center gap-1.5 whitespace-nowrap rounded px-1 py-0.5 transition-colors ${flashCls}`}
                  >
                    <span className="text-[var(--text-muted)] font-medium">{t.short}</span>
                    <RollingNumber
                      value={t.price}
                      className="text-[var(--text-primary)] font-semibold"
                    />
                    {t.changePct !== null && (
                      <RollingNumber
                        value={formatSignedPct(t.changePct)}
                        className={t.changePct >= 0 ? "text-[var(--up)]" : "text-[var(--down)]"}
                      />
                    )}
                    {t.proxyChg !== null && (
                      <span
                        title={`${t.proxyLabel ?? "盘前期货"} ${formatSignedPct(t.proxyChg)}`}
                        className="text-[10px] text-[var(--accent-warn)] font-medium"
                      >
                        期{formatSignedPct(t.proxyChg)}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>

            {/* Custom Styled Timezone Dropdown (desktop; mobile drawer handles it) */}
            <div ref={tzMenuRef} className="relative hidden lg:block">
              <button
                type="button"
                onClick={() => setTzMenuOpen((open) => !open)}
                className="h-8 px-2.5 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-control)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-frame)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center gap-1.5 whitespace-nowrap"
                aria-haspopup="menu"
                aria-expanded={tzMenuOpen}
              >
                <Globe
                  className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                  strokeWidth={1.5}
                />
                <span>{currentTz.label}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-150 ${
                    tzMenuOpen ? "rotate-180" : ""
                  }`}
                  strokeWidth={1.5}
                />
              </button>

              {tzMenuOpen && (
                <div
                  role="menu"
                  className="animate-panel-enter absolute right-0 mt-1.5 w-44 rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-1.5 z-40"
                >
                  {TIMEZONE_OPTIONS.map((opt) => {
                    const active = opt.value === timezone;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => {
                          setTimezone(opt.value);
                          setTzMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[var(--radius-control)] text-xs transition-colors ${
                          active
                            ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span className="flex flex-col items-start">
                          <span>{opt.label}</span>
                          <span className="text-[10px] font-num text-[var(--text-muted)] font-normal">
                            {opt.sub}
                          </span>
                        </span>
                        {active && (
                          <Check
                            className="w-3.5 h-3.5 text-[var(--accent-brand)] shrink-0"
                            strokeWidth={2}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Dark / Light Theme Toggle */}
            <button
              type="button"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="h-9 w-9 lg:h-8 lg:w-8 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-control)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-frame)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-center cursor-pointer"
              aria-label="切换明暗主题"
              title={theme === "dark" ? "切换为亮色模式" : "切换为暗色模式"}
            >
              {theme === "dark" ? (
                <Sun className="w-4 h-4" strokeWidth={1.5} />
              ) : (
                <Moon className="w-4 h-4" strokeWidth={1.5} />
              )}
            </button>

            {/* Simple Account Auth Pill */}
            {authMe?.authenticated && authMe.user && (
              <div className="hidden lg:flex items-center gap-1.5 h-8 pl-2.5 pr-1 rounded-[var(--radius-control)] border-[1.5px] border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-control)] text-xs">
                <User
                  className="w-3.5 h-3.5 text-[var(--accent-brand)] shrink-0"
                  strokeWidth={1.75}
                />
                <span className="font-medium text-[var(--text-primary)] max-w-[96px] truncate">
                  {authMe.user.username}
                </span>
                {isAdmin && (
                  <span className="px-1.5 py-0.5 rounded-[var(--radius-pill)] border border-[var(--accent-brand-border)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] text-[10px] font-bold leading-none">
                    超管
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => logoutMutation.mutate()}
                  disabled={logoutMutation.isPending}
                  title="退出登录"
                  aria-label="退出登录"
                  className="p-1 rounded-[var(--radius-pill)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              </div>
            )}
          </div>
          <MarketSessionRail />
        </header>

        <main className="flex-1 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:p-6 lg:pb-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Lightweight Cmd+K Command Palette */}
      {cmdOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4">
          <button
            type="button"
            aria-label="关闭命令面板"
            onClick={() => setCmdOpen(false)}
            className="fixed inset-0 bg-black/60"
          />
          <div className="animate-panel-enter relative z-10 w-full max-w-lg rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] overflow-hidden">
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-subtle)]">
              <Search className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
              <input
                ref={cmdInputRef}
                type="text"
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  if (symbolResults[0]) {
                    jumpTo(`/stock/${encodeURIComponent(symbolResults[0].symbol)}`);
                  } else if (isDirectTicker) {
                    jumpTo(`/stock/${encodeURIComponent(upperCmd)}`);
                  } else if (filteredItems[0]) {
                    jumpTo(filteredItems[0].to);
                  }
                }}
                placeholder="输入代码 / 公司名（如 NVDA、英伟达）或目录..."
                className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              <kbd className="font-num text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                ESC
              </kbd>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-1">
              {trimmedCmd.length > 0 && (symbolResults.length > 0 || isDirectTicker) && (
                <div className="space-y-0.5 pb-1.5 border-b border-[var(--border-subtle)]">
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    个股直达
                  </div>
                  {symbolResults.slice(0, 6).map((item) => (
                    <button
                      key={item.symbol}
                      type="button"
                      onClick={() => jumpTo(`/stock/${encodeURIComponent(item.symbol)}`)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--radius-control)] text-left hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <span className="flex items-center gap-2.5 text-sm text-[var(--text-primary)] min-w-0">
                        <span className="font-num font-bold text-[var(--accent-brand)] shrink-0">
                          {item.symbol}
                        </span>
                        <span className="truncate text-xs text-[var(--text-secondary)]">
                          {item.name}
                        </span>
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                        {item.sector_cn}
                      </span>
                    </button>
                  ))}
                  {isDirectTicker && !hasExactSymbol && (
                    <button
                      type="button"
                      onClick={() => jumpTo(`/stock/${encodeURIComponent(upperCmd)}`)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--radius-control)] text-left hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <span className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                        <span className="font-num font-bold text-[var(--accent-brand)]">
                          {upperCmd}
                        </span>
                        <span className="text-xs text-[var(--text-secondary)]">
                          直达美股个股详情页
                        </span>
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)]">Enter ↵</span>
                    </button>
                  )}
                </div>
              )}

              {filteredItems.length > 0 && (
                <div className="space-y-0.5">
                  {trimmedCmd.length > 0 && (
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      功能目录
                    </div>
                  )}
                  {filteredItems.map(({ to, label, shortDesc, icon: Icon }) => (
                    <button
                      key={to}
                      type="button"
                      onClick={() => jumpTo(to)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--radius-control)] text-left hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <span className="flex items-center gap-2.5 text-sm text-[var(--text-primary)]">
                        <Icon className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                        <span>{label}</span>
                      </span>
                      <span className="text-xs text-[var(--text-muted)] truncate">{shortDesc}</span>
                    </button>
                  ))}
                </div>
              )}

              {filteredItems.length === 0 && symbolResults.length === 0 && !isDirectTicker && (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                  未找到匹配的标的或目录
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
