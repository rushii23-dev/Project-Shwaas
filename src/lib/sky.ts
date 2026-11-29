/**
 * Colour of the sky for a given AQI. The planner's hero literally shows what
 * the number means: a clear blue sky turns sepia and the skyline fades as smog
 * thickens.
 */

type RGB = readonly [number, number, number];

const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const toHex = (c: RGB) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

interface Stop {
  at: number;
  top: RGB;
  horizon: RGB;
}

/** Sky colours at increasing smog severity, keeping >= 5:1 text contrast at every AQI. */
const DAY_STOPS: readonly [Stop, ...Stop[]] = [
  { at: 0, top: hex("#4f93d3"), horizon: hex("#cde3f3") },
  { at: 0.35, top: hex("#8aa9c0"), horizon: hex("#e2dccb") },
  { at: 0.72, top: hex("#a2947c"), horizon: hex("#d6be98") },
];

const NIGHT_STOPS: readonly [Stop, ...Stop[]] = [
  { at: 0.72, top: hex("#4c3d32"), horizon: hex("#6e5742") },
  { at: 1, top: hex("#30261f"), horizon: hex("#4e3c2c") },
];

function sampleStops(stops: readonly [Stop, ...Stop[]], s: number): [RGB, RGB] {
  for (let i = 0; i < stops.length - 1; i++) {
    const lo = stops[i];
    const hi = stops[i + 1];
    if (lo && hi && s <= hi.at) {
      const t = (s - lo.at) / (hi.at - lo.at);
      return [mix(lo.top, hi.top, t), mix(lo.horizon, hi.horizon, t)];
    }
  }
  const last = stops[stops.length - 1] ?? stops[0];
  return [last.top, last.horizon];
}

export interface Sky {
  /** 0 (clean) … 1 (hazardous). */
  severity: number;
  top: string;
  horizon: string;
  /** Opacity of the haze layer. */
  haze: number;
  /** How visible the skyline is through the smog. */
  skyline: number;
  /** Headline text colour with >= 5:1 contrast on this sky. */
  ink: string;
}

export function severityFor(aqi: number): number {
  return Math.min(1, Math.max(0, (aqi - 25) / 300));
}

export function skyFor(aqi: number): Sky {
  const s = severityFor(aqi);
  const dark = s > 0.72;
  const [top, horizon] = sampleStops(dark ? NIGHT_STOPS : DAY_STOPS, s);
  return {
    severity: s,
    top: toHex(top),
    horizon: toHex(horizon),
    haze: 0.15 + s * 0.75,
    skyline: 1 - s * 0.78,
    ink: dark ? "#fbf6ee" : "#141b26",
  };
}
