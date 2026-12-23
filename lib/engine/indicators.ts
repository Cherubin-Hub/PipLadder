import type { Candle } from "./types";

/** Periods of the two EMA lines on the chart. */
export const CHART_EMA = { fast: 20, slow: 50 };

/** EMA seeded with the SMA of the first `period` values. Indexes before that are NaN. */
export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function trueRange(c: Candle[], i: number): number {
  if (i === 0) return c[0].high - c[0].low;
  const pc = c[i - 1].close;
  return Math.max(c[i].high - c[i].low, Math.abs(c[i].high - pc), Math.abs(c[i].low - pc));
}

/** Wilder's ATR. First value at index period-1 is the SMA of TR. */
export function atr(c: Candle[], period = 14): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  if (c.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += trueRange(c, i);
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < c.length; i++) {
    prev = (prev * (period - 1) + trueRange(c, i)) / period;
    out[i] = prev;
  }
  return out;
}

export interface Swing {
  index: number;
  price: number;
  kind: "high" | "low";
}

/**
 * Fractal swings: bar i is a swing high if its high is strictly above the `strength`
 * bars to the left and >= the `strength` bars to the right (mirror for lows).
 * Only CONFIRMED swings are returned (i + strength must exist).
 */
export function swings(c: Candle[], strength = 3): Swing[] {
  const out: Swing[] = [];
  for (let i = strength; i < c.length - strength; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= strength; j++) {
      if (!(c[i].high > c[i - j].high && c[i].high >= c[i + j].high)) isHigh = false;
      if (!(c[i].low < c[i - j].low && c[i].low <= c[i + j].low)) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) out.push({ index: i, price: c[i].high, kind: "high" });
    if (isLow) out.push({ index: i, price: c[i].low, kind: "low" });
  }
  return out;
}
