import { describe, expect, it } from "vitest";
import { aggregate, planSetup, trendBias } from "@/lib/engine/dayplan";
import { DEFAULT_SETTINGS, type Settings, type Signal } from "@/lib/engine/schema";
import { nyCloseAfter } from "@/lib/engine/sessions";
import { computeStats, updateSignal } from "@/lib/engine/tracker";
import type { Candle } from "@/lib/engine/types";
import { SyntheticMarket } from "@/lib/market/synthetic";
import { findWatchZones } from "@/lib/engine/watchzones";

const sec = (iso: string) => Date.parse(iso) / 1000;

describe("nyCloseAfter", () => {
  it("is 22:00 UTC in winter and 21:00 UTC in summer", () => {
    expect(nyCloseAfter(sec("2026-12-15T15:00:00Z"))).toBe(sec("2026-12-15T22:00:00Z"));
    expect(nyCloseAfter(sec("2026-07-15T12:00:00Z"))).toBe(sec("2026-07-15T21:00:00Z"));
  });
  it("rolls to the next day at or after the close", () => {
    expect(nyCloseAfter(sec("2026-12-15T22:00:00Z"))).toBe(sec("2026-12-16T22:00:00Z"));
    expect(nyCloseAfter(sec("2026-12-15T23:30:00Z"))).toBe(sec("2026-12-16T22:00:00Z"));
  });
  it("handles the DST change days", () => {
    // US clocks go forward on 8 Mar 2026 and back on 1 Nov 2026.
    expect(nyCloseAfter(sec("2026-03-09T10:00:00Z"))).toBe(sec("2026-03-09T21:00:00Z"));
    expect(nyCloseAfter(sec("2026-11-02T10:00:00Z"))).toBe(sec("2026-11-02T22:00:00Z"));
  });
});

describe("aggregate", () => {
  const h1 = (i: number, o: number, h: number, l: number, c: number): Candle => ({ time: sec("2026-12-14T00:00:00Z") + i * 3600, open: o, high: h, low: l, close: c });
  it("builds complete 4h bars on UTC boundaries and drops the forming one", () => {
    const bars = [h1(0, 1, 2, 0.5, 1.5), h1(1, 1.5, 3, 1, 2), h1(2, 2, 2.5, 0.2, 1), h1(3, 1, 1.2, 0.9, 1.1), h1(4, 1.1, 1.3, 1, 1.2)];
    const out = aggregate(bars, 14400, 3600);
    expect(out).toEqual([{ time: bars[0].time, open: 1, high: 3, low: 0.2, close: 1.1 }]);
  });
});

describe("trendBias", () => {
  const series = (step: number): Candle[] =>
    Array.from({ length: 80 }, (_, i) => ({ time: i * 14400, open: 100 + i * step, high: 100.5 + i * step, low: 99.5 + i * step, close: 100 + i * step }));
  it("reads up, down and range", () => {
    expect(trendBias(series(0.5), 20, 50)).toBe("up");
    expect(trendBias(series(-0.5), 20, 50)).toBe("down");
    expect(trendBias(series(0.5).slice(0, 30), 20, 50)).toBe("range"); // not enough data
  });
});

describe("pending limit orders", () => {
  const until = sec("2026-12-15T22:00:00Z");
  const base: Signal = {
    id: "p", pair: "EUR/USD", timeframe: "1h", strategy: "smc", setup: "ob-limit", direction: "BUY",
    entry: 1.1, stop_loss: 1.09, take_profit_1: 1.12, take_profit_2: 1.13, rr_ratio: 2, atr: 0.002,
    session: "london", confidence_score: 0.6, confidence_reason: "", reason_source: "template", indicators: {},
    created_at: "2026-12-15T08:00:00.000Z", bar_time: sec("2026-12-15T07:00:00Z"), status: "pending", active: true,
    closed_at: null, result_r: null, bars_open: 0, feed: "twelvedata", order: "limit",
    valid_until: new Date(until * 1000).toISOString(), close_at_valid_until: true, filled_at: null, setup_key: "k",
  };
  const bar = (closeIso: string, high: number, low: number, close: number) => ({ high, low, close, time: sec(closeIso), start: sec(closeIso) - 3600, isBarClose: true });

  it("waits while price stays away", () => {
    expect(updateSignal(base, bar("2026-12-15T09:00:00Z", 1.11, 1.101, 1.105), 48)).toBeNull();
  });
  it("fills when price touches the entry", () => {
    const s = updateSignal(base, bar("2026-12-15T09:00:00Z", 1.105, 1.0995, 1.102), 48)!;
    expect(s.status).toBe("open");
    expect(s.filled_at).toBe("2026-12-15T09:00:00.000Z");
  });
  it("counts a fill and stop in the same bar as a loss", () => {
    const s = updateSignal(base, bar("2026-12-15T09:00:00Z", 1.105, 1.0895, 1.095), 48)!;
    expect([s.status, s.result_r, s.active]).toEqual(["sl", -1, false]);
  });
  it("does not count a target hit on the fill bar", () => {
    const s = updateSignal(base, bar("2026-12-15T09:00:00Z", 1.125, 1.0995, 1.12), 48)!;
    expect(s.status).toBe("open");
  });
  it("cancels when price reaches TP1 without filling", () => {
    const s = updateSignal(base, bar("2026-12-15T09:00:00Z", 1.1205, 1.101, 1.12), 48)!;
    expect([s.status, s.active, s.result_r]).toEqual(["cancelled", false, null]);
  });
  it("cancels at the New York close if unfilled", () => {
    const s = updateSignal(base, bar("2026-12-15T22:00:00Z", 1.11, 1.101, 1.105), 48)!;
    expect(s.status).toBe("cancelled");
  });
  it("never fills on a bar that starts after the deadline", () => {
    const s = updateSignal(base, bar("2026-12-16T09:00:00Z", 1.105, 1.095, 1.1), 48)!;
    expect(s.status).toBe("cancelled");
  });
  it("closes a filled trade at the New York close, marked to market", () => {
    const filled: Signal = { ...base, status: "open", filled_at: "2026-12-15T09:00:00.000Z" };
    const s = updateSignal(filled, bar("2026-12-15T22:00:00Z", 1.106, 1.103, 1.105), 48)!;
    expect([s.status, s.result_r]).toEqual(["expired", 0.5]);
  });
  it("leaves cancelled orders out of the stats", () => {
    const st = computeStats([
      { ...base, id: "a", status: "cancelled", active: false },
      { ...base, id: "b", status: "sl", active: false, result_r: -1 },
      { ...base, id: "c", status: "tp2", active: false, result_r: 3 },
      { ...base, id: "d" },
    ]);
    expect([st.total, st.closed, st.wins, st.cancelled, st.pending, st.avgR]).toEqual([3, 2, 1, 1, 1, 1]);
  });
});

describe("planSetup on generated data", () => {
  const settings: Settings = { ...DEFAULT_SETTINGS, dayplan: { ...DEFAULT_SETTINGS.dayplan } };
  const candles = new SyntheticMarket("EUR/USD", 11).history(3000, sec("2026-12-11T21:00:00Z"), 3600);
  const setups: { res: ReturnType<typeof planSetup>; close: number; closeTime: number }[] = [];
  for (let i = 400; i < candles.length; i++) {
    const window = candles.slice(i - 400, i + 1);
    const res = planSetup("EUR/USD", window, settings, candles[i].time + 3600);
    if (res.kind === "setup") setups.push({ res, close: candles[i].close, closeTime: candles[i].time + 3600 });
  }
  it("finds setups", () => {
    expect(setups.length).toBeGreaterThan(5);
  });
  it("only posts genuine pending orders in the trend direction, valid until the next NY close", () => {
    for (const { res, close, closeTime } of setups) {
      if (res.kind !== "setup") continue;
      const { levels: l } = res;
      const buy = l.direction === "BUY";
      expect(buy ? l.entry < close : l.entry > close).toBe(true);
      expect(buy ? l.stop_loss < l.entry && l.entry < l.take_profit_1 : l.stop_loss > l.entry && l.entry > l.take_profit_1).toBe(true);
      expect(res.bias).toBe(buy ? "up" : "down");
      expect(res.validUntil).toBe(nyCloseAfter(closeTime));
      expect(res.validUntil - closeTime).toBeGreaterThan(settings.dayplan.lastEntryHours * 3600);
    }
  });
});

describe("findWatchZones", () => {
  const settings: Settings = { ...DEFAULT_SETTINGS, strategy: "smc", timeframe: "1h" };
  const candles = new SyntheticMarket("GBP/USD", 5).history(2500, sec("2026-12-11T21:00:00Z"), 3600);
  const seen: { zones: ReturnType<typeof findWatchZones>; next: Candle; close: number }[] = [];
  for (let i = 400; i < candles.length - 1; i++) {
    const w = candles.slice(i - 400, i + 1);
    seen.push({ zones: findWatchZones("GBP/USD", w, settings), next: candles[i + 1], close: candles[i].close });
  }
  const all = seen.flatMap((s) => s.zones.map((z) => ({ z, close: s.close })));

  it("lists zones", () => {
    expect(all.length).toBeGreaterThan(20);
  });
  it("lists zones near price, with the stop beyond the zone", () => {
    for (const { z, close } of all) {
      const buy = z.direction === "BUY";
      expect(z.lo).toBeLessThan(z.hi);
      // Usually price is still beyond the midpoint. Right after the break-of-structure candle it
      // can already sit inside the zone (that candle isn't a touch); it is never far past it.
      expect(buy ? close >= z.lo - (z.hi - z.lo) * 2 : close <= z.hi + (z.hi - z.lo) * 2).toBe(true);
      expect(buy ? z.stopIfTriggered < z.lo : z.stopIfTriggered > z.hi).toBe(true);
      expect(z.closeBeyond).toBe(buy ? z.lo : z.hi);
      expect(z.distanceAtr).toBeLessThanOrEqual(3);
    }
  });
  it("drops a zone once price reaches its midpoint", () => {
    for (let k = 0; k < seen.length - 1; k++) {
      for (const z of seen[k].zones) {
        const touched = z.direction === "BUY" ? seen[k].next.low <= z.mid : seen[k].next.high >= z.mid;
        if (touched) expect(seen[k + 1].zones.some((x) => x.key === z.key)).toBe(false);
      }
    }
  });
});
