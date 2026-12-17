import { AppShell } from "@/app/layout/AppShell";
import { AdminPage } from "@/features/admin/AdminPage";
import { UsersPage } from "@/features/admin/UsersPage";
import { AuthGatePage } from "@/features/auth/AuthGatePage";
import { useAuthMe } from "@/features/auth/api";
import { CalendarPage } from "@/features/calendar/CalendarPage";
import { ChainPage } from "@/features/chain/ChainPage";
import { ChipsPage } from "@/features/chips/ChipsPage";
import { DashboardPage } from "@/features/dashboard/DashboardPage";
import { PublicTweetsPage } from "@/features/public-tweets/PublicTweetsPage";
import { SectorsPage } from "@/features/sectors/SectorsPage";
import { StockDetailPage } from "@/features/stock-detail/StockDetailPage";
import { ToolsPage } from "@/features/tools/ToolsPage";
import { WatchlistPage } from "@/features/watchlist/WatchlistPage";
import { WirePage } from "@/features/wire/WirePage";
import { WatchlistSyncBridge } from "@/shared/components/WatchlistSyncBridge";
import { hydrateQueryCache, persistQueryCache } from "@/shared/lib/queryPersist";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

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
      </AppShell>
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          {/* Public shareable feed: no auth gate, no app shell, no private stores */}
          <Route path="/tweets" element={<PublicTweetsPage />} />
          <Route path="*" element={<AuthenticatedApp />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
