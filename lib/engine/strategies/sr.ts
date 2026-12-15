import { swings } from "../indicators";
import { SrParams } from "../schema";
import type { Candle, RawSignal } from "../types";
import type { Strategy } from "./index";

export interface Zone {
  lo: number;
  hi: number;
  touches: number;
}

/** Cluster swing prices that sit within `tol` of each other into zones. */
export function buildZones(prices: number[], tol: number): Zone[] {
  const sorted = [...prices].sort((a, b) => a - b);
  const zones: Zone[] = [];
  for (const p of sorted) {
    const z = zones[zones.length - 1];
    if (z && p - z.hi <= tol) {
      z.hi = p;
      z.touches++;
    } else {
      zones.push({ lo: p, hi: p, touches: 1 });
    }
  }
  return zones;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export const supportResistance: Strategy<SrParams> = {
  id: "sr",
  name: "Support / Resistance",
  summary: "Swing-high/low zones. Enter on a breakout-and-retest, or a strong wick rejection from a zone.",
  params: SrParams,
  fields: [
    { key: "swingStrength", label: "Swing strength", type: "int", min: 2, max: 10, help: "Bars on each side of a fractal" },
    { key: "zoneLookback", label: "Zone lookback (bars)", type: "int", min: 30, max: 400 },
    { key: "mergeAtr", label: "Zone merge (×ATR)", type: "number", min: 0.05, max: 1, step: 0.05 },
    { key: "retestWindow", label: "Retest window (bars)", type: "int", min: 3, max: 60 },
    { key: "minWickPct", label: "Min rejection wick", type: "number", min: 0.3, max: 0.9, step: 0.05, help: "Wick as a fraction of bar range" },
  ],
  warmup: (p) => p.zoneLookback + p.swingStrength * 2,

  evaluate(c, ctx, p) {
    const i = c.length - 1;
    if (i < this.warmup(p)) return null;
    const a = ctx.atr[i];
    if (!Number.isFinite(a) || a <= 0) return null;

    const start = i - p.zoneLookback;
    const window = c.slice(start, i); // exclude the trigger bar itself
    const sw = swings(window, p.swingStrength);
    if (sw.length < 2) return null;
    const zones = buildZones(sw.map((s) => s.price), p.mergeAtr * a);

    const bar = c[i];
    const range = bar.high - bar.low;
    if (range <= 0) return null;
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const upperWick = bar.high - Math.max(bar.open, bar.close);

    const candidates: (RawSignal & { score: number })[] = [];

    for (const z of zones) {
      // ---- Bullish rejection: wick into zone, close back above it.
      if (
        bar.low <= z.hi &&
        bar.close > z.hi &&
        lowerWick / range >= p.minWickPct &&
        c[i - 1].close > z.lo
      ) {
        candidates.push(make("BUY", "rejection", z, bar, a, Math.min(z.lo, bar.low), lowerWick / range));
      }
      // ---- Bearish rejection.
      if (
        bar.high >= z.lo &&
        bar.close < z.lo &&
        upperWick / range >= p.minWickPct &&
        c[i - 1].close < z.hi
      ) {
        candidates.push(make("SELL", "rejection", z, bar, a, Math.max(z.hi, bar.high), upperWick / range));
      }
      // ---- Breakout + retest.
      const k = breakoutIndex(c, i, z, p.retestWindow);
      if (k.up !== -1 && bar.low <= z.hi + 0.1 * a && bar.close > z.hi) {
        candidates.push(make("BUY", "breakout-retest", z, bar, a, Math.min(z.lo, bar.low), 0.6));
      }
      if (k.down !== -1 && bar.high >= z.lo - 0.1 * a && bar.close < z.lo) {
        candidates.push(make("SELL", "breakout-retest", z, bar, a, Math.max(z.hi, bar.high), 0.6));
      }
    }
    if (!candidates.length) return null;
    candidates.sort((x, y) => y.score - x.score);
    // Conflicting directions on the same bar → no trade.
    if (candidates.some((cd) => cd.direction !== candidates[0].direction)) return null;
    const { score: _score, ...best } = candidates[0];
    void _score;
    return best;
  },
};

/** Find a breakout bar k (i-window ≤ k ≤ i-2) and check every close since stayed on the breakout side. */
function breakoutIndex(c: Candle[], i: number, z: Zone, window: number) {
  let up = -1;
  let down = -1;
  for (let k = i - 2; k >= Math.max(1, i - window); k--) {
    if (up === -1 && c[k - 1].close <= z.hi && c[k].close > z.hi) {
      let held = true;
      for (let j = k + 1; j < i; j++) if (c[j].close <= z.lo) held = false;
      if (held) up = k;
    }
    if (down === -1 && c[k - 1].close >= z.lo && c[k].close < z.lo) {
      let held = true;
      for (let j = k + 1; j < i; j++) if (c[j].close >= z.hi) held = false;
      if (held) down = k;
    }
  }
  return { up, down };
}

function make(
  direction: "BUY" | "SELL",
  setup: string,
  z: Zone,
  bar: Candle,
  a: number,
  structureLevel: number,
  quality: number,
): RawSignal & { score: number } {
  const confluence = clamp01(0.35 + Math.min(z.touches, 4) * 0.08 + quality * 0.25);
  return {
    direction,
    entry: bar.close,
    structureLevel,
    confluence,
    setup,
    score: confluence,
    notes: [
      `${setup === "rejection" ? "Wick rejection" : "Breakout retest"} of a ${z.touches}-touch zone ${z.lo.toPrecision(6)}–${z.hi.toPrecision(6)}`,
      `closed ${direction === "BUY" ? "above" : "below"} the zone`,
      `stop beyond the zone's far side`,
    ],
    indicators: { zoneLo: z.lo, zoneHi: z.hi, zoneTouches: z.touches, atr: a },
  };
}
