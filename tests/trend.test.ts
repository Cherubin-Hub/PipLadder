import { describe, expect, it } from "vitest";
import type { Signal } from "@/lib/engine/schema";
import { nyCloseAfter } from "@/lib/engine/sessions";
import { afterTrigger, computeStats, updateSignal } from "@/lib/engine/tracker";
import { aggregate, trendBias } from "@/lib/engine/trend";
import type { Candle } from "@/lib/engine/types";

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
    id: "p", pair: "EUR/USD", timeframe: "1h", strategy: "liquidity-sweep", setup: "pd-sweep", direction: "BUY",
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

describe("a 4h trade followed on 1h candles after the timeframe changes", () => {
  const T = sec("2026-12-28T00:00:00Z"); // the 4h trigger candle: 00:00 to 04:00
  const trade: Signal = {
    id: "x", pair: "EUR/USD", timeframe: "4h", strategy: "liquidity-sweep", setup: "pd-sweep", direction: "BUY",
    entry: 1.1, stop_loss: 1.09, take_profit_1: 1.115, take_profit_2: 1.125, rr_ratio: 1.5, atr: 0.002,
    session: "london", confidence_score: 0.6, confidence_reason: "", reason_source: "template", indicators: {},
    created_at: "2026-12-28T04:00:00.000Z", bar_time: T, status: "open", active: true, closed_at: null,
    result_r: null, scoring: "half", bars_open: 0, feed: "twelvedata", order: "market", valid_until: null,
    close_at_valid_until: true, filled_at: null, setup_key: null,
  };
  const run = (hours: number, tfHours: number, s: Signal = trade) => {
    for (let start = T + 4 * 3600; start < T + (4 + hours) * 3600 && s.active; start += tfHours * 3600) {
      s = updateSignal(s, { high: 1.101, low: 1.099, close: 1.1, time: start + tfHours * 3600, start, isBarClose: true }, 48) ?? s;
    }
    return s;
  };
  it("leaves out 1h candles inside its own trigger candle", () => {
    expect([1, 2, 3, 4].map((h) => afterTrigger(trade, T + h * 3600))).toEqual([false, false, false, true]);
  });
  it("counts four 1h candles as one 4h candle, so it still expires after 48 of them", () => {
    expect(run(48, 1)).toMatchObject({ active: true, bars_open: 12 });
    expect(run(47 * 4, 1)).toMatchObject({ active: true, bars_open: 47 });
    expect(run(48 * 4, 1).status).toBe("expired");
  });
  it("counts the same as before on its own timeframe, also after a clock change moves 4h candles by an hour", () => {
    expect(run(48, 4).bars_open).toBe(12);
    const start = T + 7 * 3600;
    expect(updateSignal(trade, { high: 1.101, low: 1.099, close: 1.1, time: start + 14400, start, isBarClose: true }, 48)?.bars_open).toBe(1);
  });
});
