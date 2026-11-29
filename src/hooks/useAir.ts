import { useEffect, useMemo, useState } from "react";
import { AIR_TTL_MS, airCacheKey, fetchAir, fetchAirUncached } from "../lib/api/airQuality";
import { isAbort, readCache, writeCache } from "../lib/api/http";
import { isAirSnapshot } from "../lib/guards";
import type { AirSnapshot, Place } from "../lib/types";

export interface AirState {
  snap: AirSnapshot | null;
  /** True while a network request is running (cached data may still be shown). */
  loading: boolean;
  error: boolean;
  refresh: () => void;
}

/**
 * Stale-while-revalidate air data: cached readings paint on the first render,
 * a fresh fetch follows, and data refreshes every 15 minutes while visible.
 */
export function useAir(place: Place): AirState {
  const key = airCacheKey(place);
  const [fetched, setFetched] = useState<{ key: string; snap: AirSnapshot } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [refreshReq, setRefreshReq] = useState<{ key: string; tick: number }>({ key: "", tick: 0 });
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);

  // Cached data for this place, read once per place.
  const cachedSnap = useMemo(() => readCache(key, AIR_TTL_MS, isAirSnapshot)?.data ?? null, [key]);
  const snap = fetched?.key === key ? fetched.snap : cachedSnap ? { ...cachedSnap, place } : null;
  const force = refreshReq.key === key && refreshReq.tick > 0;

  useEffect(() => {
    const c = new AbortController();
    const go = (uncached: boolean) =>
      (uncached ? fetchFresh(place, c.signal) : fetchAir(place, c.signal))
        .then((s) => {
          if (c.signal.aborted) return;
          setFetched({ key, snap: { ...s, place } });
          setFailedKey(null);
        })
        .catch((err: unknown) => {
          if (!c.signal.aborted && !isAbort(err)) setFailedKey(key);
        })
        .finally(() => {
          if (!c.signal.aborted) setRefreshingKey(null);
        });

    void go(force);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void go(false);
    }, AIR_TTL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && !readCache(key, AIR_TTL_MS, isAirSnapshot)?.fresh) void go(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      c.abort();
    };
  }, [place, key, force, refreshReq.tick]);

  return {
    snap,
    loading: refreshingKey === key || fetched?.key !== key,
    error: failedKey === key,
    refresh: () => {
      setRefreshingKey(key);
      setRefreshReq((r) => ({ key, tick: r.tick + 1 }));
    },
  };
}

async function fetchFresh(place: Place, signal: AbortSignal): Promise<AirSnapshot> {
  const data = await fetchAirUncached(place, signal);
  writeCache(airCacheKey(place), data);
  return data;
}
