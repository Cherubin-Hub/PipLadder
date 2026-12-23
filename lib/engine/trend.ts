import { ema } from "./indicators";
import type { Candle } from "./types";

// Higher-timeframe trend, read from the same candles (no extra price requests).

export type Bias = "up" | "down" | "range";

/** Group bars into larger ones on UTC boundaries; only buckets that have fully closed. */
export function aggregate(c: Candle[], bucketSec: number, barSec: number): Candle[] {
  if (!c.length) return [];
  const lastEnd = c[c.length - 1].time + barSec;
  const out: Candle[] = [];
  for (const bar of c) {
    const t = Math.floor(bar.time / bucketSec) * bucketSec;
    const cur = out[out.length - 1];
    if (cur && cur.time === t) {
      cur.high = Math.max(cur.high, bar.high);
      cur.low = Math.min(cur.low, bar.low);
      cur.close = bar.close;
    } else {
      out.push({ ...bar, time: t });
    }
  }
  if (out.length && out[out.length - 1].time + bucketSec > lastEnd) out.pop(); // still forming
  return out;
}

/** Up: close and fast EMA both above the slow EMA. Down: both below. Otherwise range. */
export function trendBias(c: Candle[], fast: number, slow: number): Bias {
  if (c.length < slow + 1) return "range";
  const closes = c.map((x) => x.close);
  const f = ema(closes, fast).at(-1)!;
  const s = ema(closes, slow).at(-1)!;
  const last = closes.at(-1)!;
  if (![f, s].every(Number.isFinite)) return "range";
  if (last > s && f > s) return "up";
  if (last < s && f < s) return "down";
  return "range";
}
