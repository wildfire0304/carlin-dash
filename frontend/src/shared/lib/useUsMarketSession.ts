import { type UsMarketSession, getUsMarketSession } from "@/shared/lib/format";
import { useEffect, useState } from "react";

/**
 * Current US market session (America/New_York), refreshed every 30s and when the
 * tab becomes visible again so tables swap columns at pre/regular/post boundaries.
 */
export function useUsMarketSession(): UsMarketSession {
  const [session, setSession] = useState<UsMarketSession>(() => getUsMarketSession());

  useEffect(() => {
    const tick = () => {
      const next = getUsMarketSession();
      setSession((prev) => (prev === next ? prev : next));
    };
    const id = window.setInterval(tick, 30_000);
    const onVisibility = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return session;
}
