import { AppShell } from "@/app/layout/AppShell";
import { AuthGatePage } from "@/features/auth/AuthGatePage";
import { useAuthMe } from "@/features/auth/api";
import { WatchlistSyncBridge } from "@/shared/components/WatchlistSyncBridge";
import { hydrateQueryCache, persistQueryCache } from "@/shared/lib/queryPersist";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

const DashboardPage = lazy(() =>
  import("@/features/dashboard/DashboardPage").then((m) => ({ default: m.DashboardPage })),
);
const SectorsPage = lazy(() =>
  import("@/features/sectors/SectorsPage").then((m) => ({ default: m.SectorsPage })),
);
const ChainPage = lazy(() =>
  import("@/features/chain/ChainPage").then((m) => ({ default: m.ChainPage })),
);
const WatchlistPage = lazy(() =>
  import("@/features/watchlist/WatchlistPage").then((m) => ({ default: m.WatchlistPage })),
);
const CalendarPage = lazy(() =>
  import("@/features/calendar/CalendarPage").then((m) => ({ default: m.CalendarPage })),
);
const ChipsPage = lazy(() =>
  import("@/features/chips/ChipsPage").then((m) => ({ default: m.ChipsPage })),
);
const ToolsPage = lazy(() =>
  import("@/features/tools/ToolsPage").then((m) => ({ default: m.ToolsPage })),
);
const StockDetailPage = lazy(() =>
  import("@/features/stock-detail/StockDetailPage").then((m) => ({ default: m.StockDetailPage })),
);
const WirePage = lazy(() =>
  import("@/features/wire/WirePage").then((m) => ({ default: m.WirePage })),
);
const AdminPage = lazy(() =>
  import("@/features/admin/AdminPage").then((m) => ({ default: m.AdminPage })),
);
const UsersPage = lazy(() =>
  import("@/features/admin/UsersPage").then((m) => ({ default: m.UsersPage })),
);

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

function PageFallback() {
  return (
    <div className="min-h-[40vh] flex items-center justify-center text-[var(--text-secondary)] text-xs gap-2">
      <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-brand)]" />
      <span>正在加载页面...</span>
    </div>
  );
}

function AuthenticatedApp() {
  const { data: authMe, isLoading } = useAuthMe();

  if (isLoading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-secondary)] text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-brand)]" />
        <span>正在校验登录状态...</span>
      </div>
    );
  }

  if (!authMe?.authenticated || !authMe.user) {
    return <AuthGatePage needsBootstrap={authMe?.needs_bootstrap ?? false} />;
  }

  const isAdmin = authMe.user.role === "admin";

  return (
    <>
      <WatchlistSyncBridge />
      <AppShell>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/sectors" element={<SectorsPage />} />
            <Route path="/chain" element={<ChainPage />} />
            <Route path="/watchlist" element={<WatchlistPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/chips" element={<ChipsPage />} />
            <Route path="/tools" element={<ToolsPage />} />
            <Route path="/stock/:symbol" element={<StockDetailPage />} />
            <Route path="/wire" element={<WirePage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route
              path="/admin/users"
              element={isAdmin ? <UsersPage /> : <Navigate to="/" replace />}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthenticatedApp />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
