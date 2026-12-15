import { swings, type Swing } from "../indicators";
import { SmcParams } from "../schema";
import type { Candle } from "../types";
import type { Strategy } from "./index";

interface Bos {
  dir: "BUY" | "SELL";
  index: number; // bar that closed through the level
  level: number;
}
interface Zone {
  kind: "ob" | "fvg";
  lo: number;
  hi: number;
  index: number;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Most recent break of structure inside the window, using swings confirmed before the break. */
export function findBos(c: Candle[], sw: Swing[], strength: number, window: number): Bos | null {
  const n = c.length;
  for (let i = n - 1; i >= Math.max(1, n - window); i--) {
    const confirmed = sw.filter((s) => s.index + strength < i);
    const hi = [...confirmed].reverse().find((s) => s.kind === "high");
    const lo = [...confirmed].reverse().find((s) => s.kind === "low");
    if (hi && c[i].close > hi.price && c[i - 1].close <= hi.price) return { dir: "BUY", index: i, level: hi.price };
    if (lo && c[i].close < lo.price && c[i - 1].close >= lo.price) return { dir: "SELL", index: i, level: lo.price };
  }
  return null;
}

/** Last opposite-coloured candle before the impulse that produced the BOS. */
export function findOrderBlock(c: Candle[], bos: Bos, search: number): Zone | null {
  for (let j = bos.index - 1; j >= Math.max(0, bos.index - search); j--) {
    const bearish = c[j].close < c[j].open;
    const bullish = c[j].close > c[j].open;
    if ((bos.dir === "BUY" && bearish) || (bos.dir === "SELL" && bullish)) {
      return { kind: "ob", lo: c[j].low, hi: c[j].high, index: j };
    }
  }
  return null;
}

/** Most recent 3-candle fair value gap in the impulse leg [from, to]. */
export function findFvg(c: Candle[], dir: "BUY" | "SELL", from: number, to: number): Zone | null {
  for (let j = to; j >= Math.max(2, from + 2); j--) {
    if (dir === "BUY" && c[j - 2].high < c[j].low) return { kind: "fvg", lo: c[j - 2].high, hi: c[j].low, index: j };
    if (dir === "SELL" && c[j - 2].low > c[j].high) return { kind: "fvg", lo: c[j].high, hi: c[j - 2].low, index: j };
  }
  return null;
}

export const smartMoney: Strategy<SmcParams> = {
  id: "smc",
  name: "Smart Money Concepts",
  summary: "Break of structure, then a first return into the order block or fair value gap. Entry at the close of the candle that tags the zone and closes back out of it.",
  params: SmcParams,
  fields: [
    { key: "swingStrength", label: "Swing strength", type: "int", min: 2, max: 10 },
    { key: "bosWindow", label: "BOS window (bars)", type: "int", min: 5, max: 100, help: "How far back a break of structure may be" },
    { key: "obSearch", label: "OB search (bars)", type: "int", min: 3, max: 30 },
    { key: "preferFvg", label: "Prefer FVG over OB", type: "boolean" },
  ],
  warmup: (p) => p.bosWindow + p.swingStrength * 4 + 20,

  evaluate(c, ctx, p) {
    const i = c.length - 1;
    if (i < this.warmup(p)) return null;
    const a = ctx.atr[i];
    if (!Number.isFinite(a) || a <= 0) return null;

    const sw = swings(c.slice(0, i), p.swingStrength); // swings must be confirmed before the trigger bar
    const bos = findBos(c.slice(0, i), sw, p.swingStrength, p.bosWindow);
    if (!bos || bos.index >= i) return null;

    const ob = findOrderBlock(c, bos, p.obSearch);
    const fvg = findFvg(c, bos.dir, ob ? ob.index : bos.index - p.obSearch, bos.index);
    const zones = [fvg, ob].filter((z): z is Zone => !!z);
    if (p.preferFvg === false) zones.reverse();
    if (!zones.length) return null;

    const bar = c[i];
    const buy = bos.dir === "BUY";

    for (const z of zones) {
      const mid = (z.lo + z.hi) / 2;
      // Zone must be untouched (mid not reached) and not invalidated between BOS and the trigger bar.
      let fresh = true;
      for (let j = Math.max(bos.index + 1, z.index + 1); j < i; j++) {
        if (buy && (c[j].low <= mid || c[j].close < z.lo)) fresh = false;
        if (!buy && (c[j].high >= mid || c[j].close > z.hi)) fresh = false;
      }
      if (!fresh) continue;

      const triggered = buy ? bar.low <= mid && bar.close > z.lo : bar.high >= mid && bar.close < z.hi;
      if (!triggered) continue;

      const overlap = ob && fvg && ob.lo <= fvg.hi && fvg.lo <= ob.hi;
      const zoneSizeAtr = (z.hi - z.lo) / a;
      const confluence = clamp01(0.45 + (overlap ? 0.2 : 0) + (zoneSizeAtr < 1.5 ? 0.1 : 0) + (z.kind === "ob" ? 0.05 : 0.08));
      return {
        direction: bos.dir,
        // Enter at the close: the zone midpoint was already traded through, so it is no longer available.
        entry: bar.close,
        structureLevel: buy ? z.lo : z.hi,
        confluence,
        setup: z.kind,
        notes: [
          `${buy ? "Bullish" : "Bearish"} BOS through ${bos.level.toPrecision(6)} ${i - bos.index} bars ago`,
          `first return into the ${z.kind === "ob" ? "order block" : "fair value gap"}: the candle reached its 50% level and closed back ${buy ? "above" : "below"} it`,
          overlap ? `OB and FVG overlap (extra confluence)` : `single-zone setup`,
          `stop beyond the zone extreme`,
        ],
        indicators: { bosLevel: bos.level, zoneLo: z.lo, zoneHi: z.hi, atr: a },
      };
    }
    return null;
  },
};
