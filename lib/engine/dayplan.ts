import { atr, ema, swings } from "./indicators";
import { instrument, roundPrice } from "./pips";
import { checkInvariants, type Levels } from "./risk";
import type { Settings } from "./schema";
import { isWeekend, nyCloseAfter, sessionAt } from "./sessions";
import { findBos, findFvg, findOrderBlock } from "./strategies/smc";
import type { Candle, RawSignal } from "./types";

/**
 * Day plan (pure; shared by the live engine and the backtest).
 *
 * After each closed 1h candle: read the 4h trend, then look for a fresh Smart Money zone
 * (order block or fair value gap left by a recent break of structure) in that direction.
 * If price hasn't returned to the zone yet, post a LIMIT order at the zone midpoint, valid
 * until the New York close. The tracker decides later whether it fills.
 */

export type Bias = "up" | "down" | "range";

export type PlanResult =
  | { kind: "setup"; raw: RawSignal; levels: Levels; confidence: number; bias: Bias; key: string; validUntil: number }
  | { kind: "none"; reason: string; bias: Bias };

const H1 = 3600;
const H4 = 4 * H1;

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

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** `c` = closed 1h candles, oldest first. `closeTime` = close time of the last one. */
export function planSetup(pair: string, c: Candle[], settings: Settings, closeTime: number): PlanResult {
  const dp = settings.dayplan;
  const p = settings.params.smc;
  const bias = trendBias(aggregate(c, H4, H1), dp.biasFast, dp.biasSlow);
  const warmup = Math.max(p.bosWindow + p.swingStrength * 4 + 20, settings.risk.atrPeriod + 1, dp.useBias ? dp.biasSlow * 4 + 8 : 0);
  if (c.length <= warmup) return { kind: "none", reason: `warming up (${c.length}/${warmup + 1} bars)`, bias };

  if (isWeekend(closeTime)) return { kind: "none", reason: "weekend", bias };
  const validUntil = nyCloseAfter(closeTime);
  const hoursLeft = (validUntil - closeTime) / 3600;
  if (hoursLeft <= dp.lastEntryHours) return { kind: "none", reason: "too close to the New York close", bias };
  if (dp.useBias && bias === "range") return { kind: "none", reason: "4h trend unclear", bias };

  const i = c.length - 1;
  const a = atr(c, settings.risk.atrPeriod)[i];
  if (!Number.isFinite(a) || a <= 0) return { kind: "none", reason: "atr-unavailable", bias };

  const sw = swings(c, p.swingStrength);
  const bos = findBos(c, sw, p.swingStrength, p.bosWindow);
  if (!bos) return { kind: "none", reason: "no break of structure", bias };
  const buy = bos.dir === "BUY";
  if (dp.useBias && (buy ? "up" : "down") !== bias) return { kind: "none", reason: `structure against the 4h trend`, bias };

  const ob = findOrderBlock(c, bos, p.obSearch);
  const fvg = findFvg(c, bos.dir, ob ? ob.index : bos.index - p.obSearch, bos.index);
  const zones = [fvg, ob].filter((z) => !!z);
  if (p.preferFvg === false) zones.reverse();

  const close = c[i].close;
  for (const z of zones) {
    const mid = (z.lo + z.hi) / 2;
    // Fresh: price hasn't come back to the midpoint, nor closed through the zone, since it formed.
    let fresh = true;
    for (let j = Math.max(bos.index + 1, z.index + 1); j <= i; j++) {
      if (buy && (c[j].low <= mid || c[j].close < z.lo)) fresh = false;
      if (!buy && (c[j].high >= mid || c[j].close > z.hi)) fresh = false;
    }
    if (!fresh) continue;
    if (Math.abs(close - mid) > dp.maxDistanceAtr * a) continue;

    const buffer = settings.risk.atrBuffer * a;
    const entry = roundPrice(pair, mid);
    const sl = roundPrice(pair, buy ? z.lo - buffer : z.hi + buffer);
    const risk = Math.abs(entry - sl);
    if (!(risk > 0)) continue;
    const r = settings.risk;
    const tp1 = roundPrice(pair, buy ? entry + r.rr1 * risk : entry - r.rr1 * risk);
    const tp2 = roundPrice(pair, buy ? entry + r.rr2 * risk : entry - r.rr2 * risk);
    const rr = Math.round((Math.abs(tp1 - entry) / risk) * 100) / 100;
    if (rr < r.minRR) continue;
    const inst = instrument(pair);
    if (inst.typicalSpreadPips * inst.pipSize > (r.maxSpreadPctOfRisk / 100) * risk) continue;
    const levels: Levels = {
      direction: bos.dir,
      entry,
      stop_loss: sl,
      take_profit_1: tp1,
      take_profit_2: tp2,
      rr_ratio: rr,
      atr: a,
      session: sessionAt(closeTime).label,
    };
    if (checkInvariants(levels)) continue;
    // A buy limit must sit below the current price (a sell limit above), or it isn't pending.
    if (buy ? entry >= close : entry <= close) continue;

    const overlap = ob && fvg && ob.lo <= fvg.hi && fvg.lo <= ob.hi;
    const confidence = Math.round(
      clamp01(0.45 + (overlap ? 0.2 : 0) + ((z.hi - z.lo) / a < 1.5 ? 0.1 : 0) + (z.kind === "ob" ? 0.05 : 0.08) + (dp.useBias ? 0.05 : 0)) * 100,
    ) / 100;
    const zoneName = z.kind === "ob" ? "order block" : "fair value gap";
    const raw: RawSignal = {
      direction: bos.dir,
      entry,
      structureLevel: buy ? z.lo : z.hi,
      confluence: confidence,
      setup: `${z.kind}-limit`,
      notes: [
        `4h trend ${bias}${dp.useBias ? "" : " (filter off)"}`,
        `${buy ? "bullish" : "bearish"} break of structure through ${bos.level.toPrecision(6)} ${i - bos.index} bars ago`,
        `${buy ? "buy" : "sell"} limit at the 50% level of the untouched ${zoneName}`,
        overlap ? "order block and fair value gap overlap" : "single-zone setup",
      ],
      indicators: { bosLevel: bos.level, zoneLo: z.lo, zoneHi: z.hi, atr: a, bosTime: c[bos.index].time },
    };
    const key = `${pair}:${bos.dir}:${c[bos.index].time}:${z.kind}:${z.lo}:${z.hi}`;
    return { kind: "setup", raw, levels, confidence, bias, key, validUntil };
  }
  return { kind: "none", reason: "no fresh zone", bias };
}
