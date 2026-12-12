import { usePreferencesStore } from "@/shared/stores/preferences";
import {
  Activity,
  Calendar,
  Flame,
  Gauge,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Star,
  Sun,
  Wrench,
} from "lucide-react";
import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";

interface NavItem {
  to: string;
  label: string;
  icon: typeof Gauge;
  mobilePrimary?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "驾驶舱", icon: Gauge, mobilePrimary: true },
  { to: "/sectors", label: "板块", icon: Layers, mobilePrimary: true },
  { to: "/watchlist", label: "自选", icon: Star, mobilePrimary: true },
  { to: "/calendar", label: "日历", icon: Calendar, mobilePrimary: true },
  { to: "/chips", label: "筹码", icon: Flame },
  { to: "/tools", label: "工具箱", icon: Wrench },
  { to: "/wire", label: "快讯", icon: Radio, mobilePrimary: true },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { theme, colorScheme, sidebarCollapsed, setTheme, setColorScheme, toggleSidebar } =
    usePreferencesStore();

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-[width] duration-200 ${
          sidebarCollapsed ? "w-16" : "w-56"
        }`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <Activity className="w-5 h-5 shrink-0 text-[var(--accent-brand)]" strokeWidth={1.75} />
            {!sidebarCollapsed && (
              <span className="font-semibold tracking-tight text-sm truncate">Carlin-Dash</span>
            )}
          </div>
          <button
            type="button"
            onClick={toggleSidebar}
            className="p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            aria-label="切换侧边栏"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" strokeWidth={1.5} />
            ) : (
              <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} />
            )}
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-1">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                  isActive
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              {!sidebarCollapsed && <span className="truncate">{label}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            title="切换明暗主题"
          >
            {theme === "dark" ? (
              <Sun className="w-4 h-4" strokeWidth={1.5} />
            ) : (
              <Moon className="w-4 h-4" strokeWidth={1.5} />
            )}
          </button>
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setColorScheme(colorScheme === "cn" ? "us" : "cn")}
              className="px-2.5 py-1 rounded-md text-xs border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {colorScheme === "cn" ? "红涨绿跌" : "绿涨红跌"}
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (Desktop ticker strip & Mobile header) */}
        <header className="h-14 px-4 lg:px-6 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 backdrop-blur-md sticky top-0 z-20">
          <div className="flex items-center gap-2 lg:hidden">
            <Activity className="w-5 h-5 text-[var(--accent-brand)]" strokeWidth={1.75} />
            <span className="font-semibold text-sm tracking-tight">Carlin-Dash</span>
          </div>
          <div className="hidden lg:flex items-center gap-4 text-xs text-[var(--text-secondary)] font-num">
            <span>SYS · SHELL READY</span>
            <span className="text-[var(--text-muted)]">|</span>
            <span>仅作客观数据展示，不构成投资建议</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="lg:hidden p-2 rounded-lg text-[var(--text-secondary)]"
              aria-label="切换主题"
            >
              {theme === "dark" ? (
                <Sun className="w-4 h-4" strokeWidth={1.5} />
              ) : (
                <Moon className="w-4 h-4" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 pb-20 lg:pb-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md safe-bottom">
        <div className="grid grid-cols-5 h-14">
          {NAV_ITEMS.filter((i) => i.mobilePrimary).map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 text-[11px] ${
                  isActive ? "text-[var(--accent-brand)] font-medium" : "text-[var(--text-muted)]"
                }`
              }
            >
              <Icon className="w-4 h-4" strokeWidth={1.5} />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
