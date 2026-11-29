/**
 * Runtime type guards for data that crosses a trust boundary: localStorage
 * (user-editable), third-party APIs and model output. TypeScript types vanish
 * at runtime; these checks are what actually stand between bad data and the UI.
 */
import type { AirSnapshot, HourPoint, Plan, RoutineKind } from "./types";

export const MAX_PLACE_NAME = 80;
export const MAX_REGION_NAME = 120;

export const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
export const isStr = (x: unknown): x is string => typeof x === "string";
export const isOptional = <T>(x: unknown, guard: (v: unknown) => v is T): x is T | undefined => x === undefined || guard(x);
export const isArrayOf = <T>(x: unknown, guard: (v: unknown) => v is T): x is T[] => Array.isArray(x) && x.every(guard);
/** Narrow an unknown value to one member of a string enum, with no cast. */
export const isOneOf = <T extends string>(list: readonly T[], x: unknown): x is T => list.some((v) => v === x);

/** Strip ASCII/C1 control characters (optionally keeping newlines) without regex control escapes. */
export function stripControlChars(s: string, keepNewlines = false): string {
  let out = "";
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    if (keepNewlines && (code === 10 || code === 13)) {
      out += ch;
      continue;
    }
    if (code < 32 || (code >= 127 && code <= 159)) {
      if (!keepNewlines) out += " ";
      continue;
    }
    out += ch;
  }
  return out;
}

/** Strip ASCII control characters, collapse whitespace, and cap length for untrusted text. */
export function sanitizeText(x: unknown, max: number): string {
  if (!isStr(x)) return "";
  return stripControlChars(x).replace(/\s+/g, " ").trim().slice(0, max);
}

/** Parse a finite number or non-empty numeric string; rejects booleans, null, and whitespace. */
export function toFiniteNumber(x: unknown): number {
  if (isNum(x)) return x;
  if (isStr(x) && x.trim() !== "") {
    const n = Number(x);
    if (Number.isFinite(n)) return n;
  }
  return Number.NaN;
}

/** Only allow explicit https:// URLs for external links. */
export function isSafeHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

export const ROUTINE_KINDS: readonly RoutineKind[] = ["outdoor", "indoor", "commute", "health", "home"];
export const isRoutineKind = (x: unknown): x is RoutineKind => isOneOf(ROUTINE_KINDS, x);

function isHourPoint(x: unknown): x is HourPoint {
  return (
    isRecord(x) &&
    isStr(x.time) &&
    isNum(x.hour) &&
    Number.isInteger(x.hour) &&
    x.hour >= 0 &&
    x.hour <= 23 &&
    isNum(x.aqi) &&
    x.aqi >= 0 &&
    x.aqi <= 1000 &&
    isNum(x.pm25) &&
    x.pm25 >= 0 &&
    isNum(x.pm10) &&
    x.pm10 >= 0 &&
    isOptional(x.windKmh, (v): v is number => isNum(v) && v >= 0) &&
    isOptional(x.blhM, (v): v is number => isNum(v) && v >= 0)
  );
}

const isNumOrNull = (x: unknown): x is number | null => x === null || isNum(x);

/** A cached forecast is only reused when every field the UI reads is present and well-typed. */
export function isAirSnapshot(x: unknown): x is AirSnapshot {
  if (!isRecord(x) || !isStr(x.timezone) || !isNum(x.fetchedAt) || x.fetchedAt < 0) return false;
  const { place, current, weather, hourly, station } = x;
  return (
    isRecord(place) &&
    isNum(place.lat) &&
    Math.abs(place.lat) <= 90 &&
    isNum(place.lon) &&
    Math.abs(place.lon) <= 180 &&
    isStr(place.name) &&
    place.name.length <= MAX_PLACE_NAME &&
    isOptional(place.region, isStr) &&
    isRecord(current) &&
    isStr(current.time) &&
    isNum(current.aqi) &&
    current.aqi >= 0 &&
    isNum(current.pm25) &&
    current.pm25 >= 0 &&
    isNum(current.pm10) &&
    current.pm10 >= 0 &&
    isNumOrNull(current.no2) &&
    isNumOrNull(current.o3) &&
    isRecord(weather) &&
    isNumOrNull(weather.tempC) &&
    isNumOrNull(weather.humidity) &&
    isNumOrNull(weather.windKmh) &&
    isArrayOf(hourly, isHourPoint) &&
    hourly.length > 0 &&
    hourly.length <= 240 &&
    (station === undefined ||
      (isRecord(station) &&
        isStr(station.name) &&
        isNum(station.aqi) &&
        station.aqi > 0 &&
        station.aqi <= 999 &&
        isNum(station.distanceKm) &&
        station.distanceKm >= 0 &&
        isStr(station.updated)))
  );
}

const isPick = (x: unknown): x is { id: string; reason: string } =>
  isRecord(x) && isStr(x.id) && x.id.length <= 40 && isStr(x.reason) && x.reason.length <= 260;

/** Plans are validated when created; this re-checks them when read back from storage. */
export function isPlan(x: unknown): x is Plan {
  return (
    isRecord(x) &&
    (x.source === "ai" || x.source === "rules") &&
    isNum(x.generatedAt) &&
    x.generatedAt >= 0 &&
    isStr(x.headline) &&
    x.headline.length > 0 &&
    x.headline.length <= 220 &&
    isStr(x.why) &&
    x.why.length <= 420 &&
    isArrayOf(
      x.routine,
      (r): r is Plan["routine"][number] =>
        isRecord(r) &&
        isStr(r.time) &&
        isStr(r.title) &&
        r.title.length <= 80 &&
        isStr(r.detail) &&
        r.detail.length <= 320 &&
        isRoutineKind(r.kind) &&
        isOptional(r.impact, (v): v is string => isStr(v) && v.length <= 200),
    ) &&
    x.routine.length > 0 &&
    x.routine.length <= 12 &&
    isArrayOf(x.indoor, isPick) &&
    x.indoor.length <= 8 &&
    isArrayOf(x.swaps, isPick) &&
    x.swaps.length <= 8
  );
}
