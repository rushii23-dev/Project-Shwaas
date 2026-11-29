/**
 * Optional: the nearest official ground monitoring station via WAQI. Shown
 * beside the model value so families can see a measured number, not only a
 * forecast. Skipped entirely when no token is configured.
 */
import { isNum, isRecord, isStr, MAX_PLACE_NAME, sanitizeText, toFiniteNumber } from "../guards";
import type { Coords, Station } from "../types";
import { fetchJson } from "./http";

const RAW_TOKEN = (import.meta.env.VITE_WAQI_TOKEN as string | undefined)?.trim() ?? "";
const TOKEN = /^[a-zA-Z0-9._-]+$/.test(RAW_TOKEN) ? RAW_TOKEN : "";
const MAX_DISTANCE_KM = 25;
const MAX_AGE_H = 6;
const MAX_FUTURE_MS = 5 * 60_000;

export function haversineKm(a: Coords, b: Coords): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Pure parser over the untrusted feed, exported for tests. Rejects offline, distant or stale stations. */
export function parseStation(feed: unknown, at: Coords, now = Date.now()): Station | undefined {
  if (!isRecord(feed) || feed.status !== "ok" || !isRecord(feed.data)) return undefined;
  const d = feed.data;
  const aqi = toFiniteNumber(d.aqi);
  const city = isRecord(d.city) ? d.city : {};
  const geo = city.geo;
  if (!Number.isFinite(aqi) || aqi <= 0 || aqi > 999 || !Array.isArray(geo) || !isNum(geo[0]) || !isNum(geo[1])) return undefined;
  if (Math.abs(geo[0]) > 90 || Math.abs(geo[1]) > 180) return undefined;
  const distanceKm = haversineKm(at, { lat: geo[0], lon: geo[1] });
  if (distanceKm > MAX_DISTANCE_KM) return undefined;
  const updated = isRecord(d.time) && isStr(d.time.iso) ? d.time.iso.trim() : "";
  const ts = Date.parse(updated);
  if (!updated || !Number.isFinite(ts) || ts - now > MAX_FUTURE_MS || now - ts > MAX_AGE_H * 3_600_000) return undefined;
  const name = sanitizeText(city.name, MAX_PLACE_NAME) || "Nearest station";
  return { name, aqi: Math.round(aqi), distanceKm: Math.round(distanceKm * 10) / 10, updated };
}

export async function fetchStation(at: Coords, signal?: AbortSignal): Promise<Station | undefined> {
  if (!TOKEN || !Number.isFinite(at.lat) || !Number.isFinite(at.lon)) return undefined;
  const url = `https://api.waqi.info/feed/geo:${at.lat};${at.lon}/?token=${encodeURIComponent(TOKEN)}`;
  return parseStation(await fetchJson(url, { signal, timeoutMs: 8_000 }), at);
}
