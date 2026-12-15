import { apiClient } from "@/api/client";
import { AppShell } from "@/app/layout/AppShell";
import { CalendarPage } from "@/features/calendar/CalendarPage";
import { ChipsPage } from "@/features/chips/ChipsPage";
import { DashboardPage } from "@/features/dashboard/DashboardPage";
import { SectorsPage } from "@/features/sectors/SectorsPage";
import { StockDetailPage } from "@/features/stock-detail/StockDetailPage";
import { ToolsPage } from "@/features/tools/ToolsPage";
import { WatchlistPage } from "@/features/watchlist/WatchlistPage";
import { WirePage } from "@/features/wire/WirePage";
import { hydrateQueryCache, persistQueryCache } from "@/shared/lib/queryPersist";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

// Warm the cache before the first render so a hard refresh paints instantly,
// then let React Query revalidate in the background.
hydrateQueryCache(queryClient);
persistQueryCache(queryClient);

function ShellPlaceholder({ title }: { title: string }) {
  const health = useQuery({
    queryKey: ["system", "health"],
    queryFn: async () => {
      const { data, error } = await apiClient.GET("/api/v1/health");
      if (error || !data) {
        throw error ?? new Error("Backend health endpoint unavailable");
      }
      return data;
    },
  });

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-3">
      <div className="text-xs uppercase tracking-wider text-[var(--text-muted)]">
        Carlin-Dash · Scaffold Ready
      </div>
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="text-sm text-[var(--text-secondary)]">
        当前为 Phase 0 工程骨架占位视图，尚未接入业务模块。
      </p>
      <div className="pt-2 text-xs font-num text-[var(--text-muted)]">
        Backend Health:{" "}
        {health.isLoading
          ? "checking..."
          : health.data
            ? `${health.data.status} (v${health.data.version}, mongo=${String(health.data.mongo_connected)})`
            : "offline"}
      </div>
    </div>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppShell>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/sectors" element={<SectorsPage />} />
            <Route path="/watchlist" element={<WatchlistPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/chips" element={<ChipsPage />} />
            <Route path="/tools" element={<ToolsPage />} />
            <Route path="/stock/:symbol" element={<StockDetailPage />} />
            <Route path="/wire" element={<WirePage />} />
            <Route path="/admin" element={<ShellPlaceholder title="系统与邀请码管理 (待实现)" />} />
          </Routes>
        </AppShell>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
