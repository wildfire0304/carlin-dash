import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeMode = "dark" | "light";
export type ColorScheme = "cn" | "us";
export type TimezoneMode = "auto" | "America/New_York" | "America/Los_Angeles" | "Asia/Shanghai";

interface PreferencesState {
  theme: ThemeMode;
  colorScheme: ColorScheme;
  timezone: TimezoneMode;
  sidebarCollapsed: boolean;
  setTheme: (theme: ThemeMode) => void;
  setColorScheme: (scheme: ColorScheme) => void;
  setTimezone: (tz: TimezoneMode) => void;
  toggleSidebar: () => void;
}

function applyDomAttributes(theme: ThemeMode, colorScheme: ColorScheme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.colorScheme = colorScheme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? "#0b0d12" : "#f4f1ea");
  }
}

export const usePreferencesStore = create<PreferencesState>()(
  persist(
    (set, get) => ({
      theme: "light",
      colorScheme: "cn",
      timezone: "auto",
      sidebarCollapsed: false,
      setTheme: (theme) => {
        applyDomAttributes(theme, get().colorScheme);
        set({ theme });
      },
      setColorScheme: (colorScheme) => {
        applyDomAttributes(get().theme, colorScheme);
        set({ colorScheme });
      },
      setTimezone: (timezone) => set({ timezone }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
    }),
    {
      name: "carlin-dash-preferences",
      onRehydrateStorage: () => (state) => {
        if (state) {
          applyDomAttributes(state.theme, state.colorScheme);
        }
      },
    },
  ),
);
