import { atr, swings } from "./indicators";
import { roundPrice } from "./pips";
import type { Settings } from "./schema";
import { findBos, findFvg, findOrderBlock } from "./strategies/smc";
import type { Candle, Direction } from "./types";

/**
 * Watch zones (pure; shared by the live engine and the backtest).
 *
 * The fresh Smart Money zones (fair value gap / order block left by the latest break of
 * structure) that price has not come back to yet. They are levels to WATCH, not trades:
 * the SMC strategy only signals when a candle dips into a zone and closes back out of it.
 * In the 1h backtest 99% of signals came from a zone listed beforehand (median 3 h ahead),
 * while only about 1 in 5 listed zones ever produced a signal.
 */
export interface WatchZone {
  /** Stable id of the zone: same zone, same key, across candles. */
  key: string;
  pair: string;
  direction: Direction;
  kind: "ob" | "fvg";
  lo: number;
  hi: number;
  /** The 50% level price must reach for a signal. */
  mid: number;
  /** A signal also needs the candle to close back beyond this level (lo for buys, hi for sells). */
  closeBeyond: number;
  /** Where the stop would go if the zone triggers (zone extreme plus the ATR buffer). */
  stopIfTriggered: number;
  /** Distance from the last close to `mid`, in ATRs. */
  distanceAtr: number;
  bosLevel: number;
  /** Open time of the candle that broke structure (unix sec). */
  bosTime: number;
}

export const DEFAULT_MAX_DISTANCE_ATR = 3;

/** `c` = closed candles, oldest first. Returns at most one FVG and one order block. */
export function findWatchZones(pair: string, c: Candle[], settings: Settings, maxDistanceAtr = DEFAULT_MAX_DISTANCE_ATR): WatchZone[] {
  const p = settings.params.smc;
  const i = c.length - 1;
  if (i < p.bosWindow + p.swingStrength * 4 + 20) return [];
  const a = atr(c, settings.risk.atrPeriod)[i];
  if (!Number.isFinite(a) || a <= 0) return [];
  const bos = findBos(c, swings(c, p.swingStrength), p.swingStrength, p.bosWindow);
  if (!bos) return [];
  const buy = bos.dir === "BUY";
  const ob = findOrderBlock(c, bos, p.obSearch);
  const fvg = findFvg(c, bos.dir, ob ? ob.index : bos.index - p.obSearch, bos.index);
  const zones = [fvg, ob];
  if (p.preferFvg === false) zones.reverse();

  const out: WatchZone[] = [];
  for (const z of zones) {
    if (!z) continue;
    const mid = (z.lo + z.hi) / 2;
    // Fresh: since the zone formed, price hasn't reached the midpoint nor closed through it.
    let fresh = true;
    for (let j = Math.max(bos.index + 1, z.index + 1); j <= i; j++) {
      if (buy && (c[j].low <= mid || c[j].close < z.lo)) fresh = false;
      if (!buy && (c[j].high >= mid || c[j].close > z.hi)) fresh = false;
    }
    if (!fresh) continue;
    const distanceAtr = Math.abs(c[i].close - mid) / a;
    if (distanceAtr > maxDistanceAtr) continue;
    const buffer = settings.risk.atrBuffer * a;
    out.push({
      key: `${pair}:${bos.dir}:${z.kind}:${z.lo}:${z.hi}`,
      pair,
      direction: bos.dir,
      kind: z.kind,
      lo: z.lo,
      hi: z.hi,
      mid: roundPrice(pair, mid),
      closeBeyond: buy ? z.lo : z.hi,
      stopIfTriggered: roundPrice(pair, buy ? z.lo - buffer : z.hi + buffer),
      distanceAtr: Math.round(distanceAtr * 100) / 100,
      bosLevel: bos.level,
      bosTime: c[bos.index].time,
    });
  }
  return out;
}
