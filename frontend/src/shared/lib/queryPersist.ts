import type { QueryClient } from "@tanstack/react-query";

/**
 * Tiny localStorage persistence for React Query, so a hard refresh paints the
 * last known data immediately instead of a full-page loading state.
 *
 * Opt in per query with `meta: { persist: true }`. Hydration runs once before
 * the first render (synchronously), then React Query revalidates in the
 * background as usual — stale-while-revalidate, just with a warm cache.
 */

const STORAGE_PREFIX = "carlin:q:v1:";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRY_CHARS = 1_000_000;

interface PersistedEntry {
  data: unknown;
  updatedAt: number;
}

let hydrating = false;
let writeDisabled = false;

function storageKey(queryKey: readonly unknown[]): string {
  return STORAGE_PREFIX + JSON.stringify(queryKey);
}

function storageKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
  }
  return keys;
}

/** Seed the query cache from localStorage. Call once, before the first render. */
export function hydrateQueryCache(client: QueryClient): void {
  if (typeof window === "undefined") return;
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return;
  }
  hydrating = true;
  try {
    for (const key of storageKeys(storage)) {
      try {
        const raw = storage.getItem(key);
        if (!raw) continue;
        const entry = JSON.parse(raw) as PersistedEntry;
        if (typeof entry?.updatedAt !== "number" || Date.now() - entry.updatedAt > MAX_AGE_MS) {
          storage.removeItem(key);
          continue;
        }
        const queryKey = JSON.parse(key.slice(STORAGE_PREFIX.length)) as unknown[];
        client.setQueryData(queryKey, entry.data, { updatedAt: entry.updatedAt });
      } catch {
        storage.removeItem(key);
      }
    }
  } finally {
    hydrating = false;
  }
}

/** Mirror successful persisted queries into localStorage. Returns an unsubscribe fn. */
export function persistQueryCache(client: QueryClient): () => void {
  if (typeof window === "undefined") return () => undefined;
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return () => undefined;
  }
  return client.getQueryCache().subscribe((event) => {
    if (hydrating || writeDisabled) return;
    if (event.type !== "updated" || event.action.type !== "success") return;
    const { query } = event;
    if (!query.meta?.persist) return;
    try {
      const entry: PersistedEntry = {
        data: query.state.data,
        updatedAt: query.state.dataUpdatedAt,
      };
      const payload = JSON.stringify(entry);
      if (payload.length > MAX_ENTRY_CHARS) return;
      storage.setItem(storageKey(query.queryKey), payload);
    } catch {
      // Quota exceeded (or storage disabled): clear our own keys and stop writing.
      writeDisabled = true;
      for (const key of storageKeys(storage)) storage.removeItem(key);
    }
  });
}
