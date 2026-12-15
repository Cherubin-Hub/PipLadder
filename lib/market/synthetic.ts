import { instrument } from "../engine/pips";
import type { Candle } from "../engine/types";

/** Small seeded PRNG (mulberry32) so demo/replay data is reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(r: () => number) {
  const u = Math.max(r(), 1e-12);
  const v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export const BASE_PRICE: Record<string, number> = {
  "EUR/USD": 1.085,
  "GBP/USD": 1.27,
  "AUD/USD": 0.66,
  "NZD/USD": 0.61,
  "USD/CAD": 1.36,
  "USD/CHF": 0.88,
  "EUR/GBP": 0.855,
  "USD/JPY": 151.2,
  "EUR/JPY": 163.5,
  "GBP/JPY": 191.8,
  "XAU/USD": 2380,
};

export function seedFor(pair: string): number {
  let h = 2166136261;
  for (const ch of pair) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/**
 * Regime-switching random walk: trends and ranges alternate so every strategy
 * gets setups. Volatility is scaled per instrument (≈ 6 pips/bar for majors).
 */
export class SyntheticMarket {
  private r: () => number;
  private price: number;
  private drift = 0;
  private regimeLeft = 0;
  readonly vol: number;

  constructor(readonly pair: string, seed = seedFor(pair)) {
    this.r = rng(seed);
    this.price = BASE_PRICE[pair] ?? 1;
    const pip = instrument(pair).pipSize;
    this.vol = pair === "XAU/USD" ? 25 * pip : 6 * pip;
  }

  /** One sub-tick price step. */
  step(scale = 1): number {
    if (this.regimeLeft-- <= 0) {
      this.regimeLeft = 40 + Math.floor(this.r() * 160);
      const trend = this.r() < 0.55;
      this.drift = trend ? (this.r() < 0.5 ? -1 : 1) * this.vol * (0.08 + this.r() * 0.12) : 0;
    }
    // mild mean-reversion in ranges keeps price from wandering off
    const base = BASE_PRICE[this.pair] ?? this.price;
    const pull = this.drift === 0 ? (base - this.price) * 0.002 : 0;
    this.price += (this.drift + pull) * scale + gauss(this.r) * this.vol * Math.sqrt(scale);
    return this.price;
  }

  /** Build one bar from `ticks` sub-steps. */
  bar(time: number, ticks = 12): Candle {
    const open = this.price;
    let high = open;
    let low = open;
    for (let k = 0; k < ticks; k++) {
      const p = this.step(1 / ticks);
      high = Math.max(high, p);
      low = Math.min(low, p);
    }
    return { time, open, high, low, close: this.price };
  }

  history(count: number, endTime: number, tfSec: number): Candle[] {
    const out: Candle[] = [];
    const start = endTime - count * tfSec;
    for (let i = 0; i < count; i++) out.push(this.bar(start + i * tfSec));
    return out;
  }

  get last() {
    return this.price;
  }
}
