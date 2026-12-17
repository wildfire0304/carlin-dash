import { hydrateWatchlistFromRemote } from "@/shared/stores/watchlist";
import { useEffect } from "react";

/**
 * Mounted only while the user is signed in. Pulls the cloud copy of the
 * watchlist once per app session (and seeds it from local storage if the
 * account has none yet).
 */
export function WatchlistSyncBridge() {
  useEffect(() => {
    void hydrateWatchlistFromRemote();
  }, []);
  return null;
}
