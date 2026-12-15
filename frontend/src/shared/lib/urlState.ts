import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * Sync a single URL search parameter with React Router (`replace: true`),
 * omitting the parameter when it equals `defaultValue` or is empty.
 */
export function useUrlParam<T extends string>(
  key: string,
  defaultValue: T,
  allowed?: readonly T[],
): [T, (next: T | ((prev: T) => T)) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get(key);
  const value: T =
    raw !== null && (!allowed || (allowed as readonly string[]).includes(raw))
      ? (raw as T)
      : defaultValue;

  const setValue = useCallback(
    (next: T | ((prev: T) => T)) => {
      setSearchParams(
        (prev) => {
          const curRaw = prev.get(key);
          const cur: T =
            curRaw !== null && (!allowed || (allowed as readonly string[]).includes(curRaw))
              ? (curRaw as T)
              : defaultValue;
          const resolved = typeof next === "function" ? next(cur) : next;
          const p = new URLSearchParams(prev);
          if (!resolved || resolved === defaultValue) {
            p.delete(key);
          } else {
            p.set(key, resolved);
          }
          return p;
        },
        { replace: true },
      );
    },
    [key, defaultValue, allowed, setSearchParams],
  );

  return [value, setValue];
}
