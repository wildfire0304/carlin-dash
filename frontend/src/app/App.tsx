import { AppShell } from "@/app/layout/AppShell";
import { AdminPage } from "@/features/admin/AdminPage";
import { CalendarPage } from "@/features/calendar/CalendarPage";
import { ChipsPage } from "@/features/chips/ChipsPage";
import { DashboardPage } from "@/features/dashboard/DashboardPage";
import { SectorsPage } from "@/features/sectors/SectorsPage";
import { StockDetailPage } from "@/features/stock-detail/StockDetailPage";
import { ToolsPage } from "@/features/tools/ToolsPage";
import { WatchlistPage } from "@/features/watchlist/WatchlistPage";
import { WirePage } from "@/features/wire/WirePage";
import { hydrateQueryCache, persistQueryCache } from "@/shared/lib/queryPersist";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
            <Route path="/admin" element={<AdminPage />} />
          </Routes>
        </AppShell>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
