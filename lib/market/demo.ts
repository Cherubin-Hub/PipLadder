import { CONFIRM_SECONDS } from "../engine/confirm";
import { TF_SECONDS, type Candle, type Timeframe } from "../engine/types";
import type { Feed, FeedHandlers } from "./feed";
import { SyntheticMarket } from "./synthetic";

const TICK_MS = 500;

/**
 * Weekday 06:00 UTC, so the demo opens just before London. Normally the most recent one
 * at or before now; if `notBefore` is later (signals from an earlier demo run exist),
 * the next weekday 06:00 after it, so a restarted demo never overlaps an earlier one.
 */
function demoStart(notBefore = 0): number {
  const d = new Date();
  d.setUTCHours(6, 0, 0, 0);
  if (d.getTime() > Date.now()) d.setUTCDate(d.getUTCDate() - 1);
  const weekend = () => d.getUTCDay() === 0 || d.getUTCDay() === 6;
  while (weekend()) d.setUTCDate(d.getUTCDate() - 1);
  while (d.getTime() / 1000 <= notBefore || weekend()) d.setUTCDate(d.getUTCDate() + 1);
  return Math.floor(d.getTime() / 1000);
}

/**
 * Accelerated simulated market: one bar every `barSeconds` real seconds, on a
 * virtual clock that starts just before the London open. No API key needed.
 */
export class DemoFeed implements Feed {
  readonly kind = "demo" as const;
  private markets = new Map<string, SyntheticMarket>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private virtualStart: number;
  private realStart = Date.now();
  private tfSec = 900;
  /** 15-minute bars built from the same ticks, so they always agree with the chart candles. */
  private quarters = new Map<string, Candle[]>();

  constructor(private barSeconds: number, notBefore = 0) {
    this.virtualStart = demoStart(notBefore);
  }

  private market(pair: string) {
    let m = this.markets.get(pair);
    if (!m) {
      m = new SyntheticMarket(pair);
      this.markets.set(pair, m);
    }
    return m;
  }

  now(): number {
    const elapsedBars = (Date.now() - this.realStart) / 1000 / this.barSeconds;
    return Math.floor(this.virtualStart + elapsedBars * this.tfSec);
  }

  async history(pair: string, tf: Timeframe, count: number) {
    this.tfSec = TF_SECONDS[tf];
    const closed = this.market(pair).history(count, this.virtualStart, this.tfSec);
    return { closed, forming: null };
  }

  /** Every 15-minute bar except the newest, which is still forming. */
  async confirmBars(pair: string, since: number): Promise<Candle[]> {
    return (this.quarters.get(pair) ?? []).slice(0, -1).filter((c) => c.time >= since);
  }

  private addQuarter(pair: string, price: number, time: number) {
    const list = this.quarters.get(pair) ?? [];
    this.quarters.set(pair, list);
    const start = Math.floor(time / CONFIRM_SECONDS) * CONFIRM_SECONDS;
    const last = list.at(-1);
    if (last?.time === start) {
      last.high = Math.max(last.high, price);
      last.low = Math.min(last.low, price);
      last.close = price;
      return;
    }
    const open = last?.close ?? price;
    list.push({ time: start, open, high: Math.max(open, price), low: Math.min(open, price), close: price });
    if (list.length > 1000) list.shift();
  }

  start(pairs: string[], tf: Timeframe, h: FeedHandlers) {
    this.tfSec = TF_SECONDS[tf];
    this.realStart = Date.now();
    const ticksPerBar = Math.max(2, Math.round((this.barSeconds * 1000) / TICK_MS));
    const forming = new Map<string, Candle>();
    let barIndex = 0;
    let tickInBar = 0;
    h.status("ok", `Demo feed: simulated prices, 1 bar every ${this.barSeconds}s (no API key needed)`);

    this.timer = setInterval(() => {
      const barTime = this.virtualStart + barIndex * this.tfSec;
      tickInBar++;
      for (const pair of pairs) {
        const m = this.market(pair);
        const p = m.step(1 / ticksPerBar);
        const f = forming.get(pair) ?? { time: barTime, open: p, high: p, low: p, close: p };
        f.high = Math.max(f.high, p);
        f.low = Math.min(f.low, p);
        f.close = p;
        forming.set(pair, f);
        // Stamp ticks strictly inside their own bar (never at the next bar's open time).
        const time = barTime + Math.floor(((tickInBar - 1) / ticksPerBar) * this.tfSec);
        this.addQuarter(pair, p, time);
        h.tick(pair, p, time);
      }
      if (tickInBar >= ticksPerBar) {
        for (const pair of pairs) {
          const f = forming.get(pair);
          if (f) h.barClosed(pair, { ...f });
        }
        forming.clear();
        barIndex++;
        tickInBar = 0;
      }
    }, TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
