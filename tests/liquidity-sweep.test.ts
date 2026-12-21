import { describe, expect, it } from "vitest";
import { evaluate } from "@/lib/engine/evaluate";
import { atr } from "@/lib/engine/indicators";
import { applyRisk, checkInvariants } from "@/lib/engine/risk";
import { DEFAULT_SETTINGS, LiquiditySweepParams, type Settings, type Signal } from "@/lib/engine/schema";
import { liquiditySweep } from "@/lib/engine/strategies/liquidity-sweep";
import { updateSignal } from "@/lib/engine/tracker";
import type { Candle } from "@/lib/engine/types";

const sec = (iso: string) => Date.parse(iso) / 1000;
const H4 = 4 * 3600;

/** Build steady 4h bars ending just before `lastDayStartIso`, returning candles for previous days. */
function make4hSeries(startIso: string, count: number, base = 1.1, step = 0, range = 0.002): Candle[] {
  const start = sec(startIso);
  return Array.from({ length: count }, (_, i) => {
    const mid = base + i * step;
    return { time: start + i * H4, open: mid, high: mid + range, low: mid - range, close: mid };
  });
}

describe("liquidity-sweep strategy", () => {
  it("detects a fresh 1-bar PDH sweep and close back inside (SELL)", () => {
    // Winter 2026-12-14 22:00 UTC starts forex day 2026-12-15 (ending 2026-12-15 22:00 UTC).
    const prevBars = make4hSeries("2026-12-01T22:00:00Z", 6 * 13, 1.1, 0, 0.002);
    // Mark yesterday's exact high on the penultimate bar of 2026-12-14.
    const yestLastIdx = prevBars.length - 1;
    const pdh = 1.106;
    prevBars[yestLastIdx] = { ...prevBars[yestLastIdx], high: pdh };

    // Today's first 4h bar stays quiet inside yesterday's range, second bar sweeps PDH and closes back below.
    const t0 = prevBars[yestLastIdx].time + H4;
    const bar0: Candle = { time: t0, open: 1.101, high: 1.103, low: 1.099, close: 1.102 };
    const sweepBar: Candle = { time: t0 + H4, open: 1.104, high: 1.107, low: 1.102, close: 1.105 }; // pierces 1.106, closes < 1.106
    const series = [...prevBars, bar0, sweepBar];

    const params = LiquiditySweepParams.parse({ usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: false, useFibLimit: false, reclaimBars: 1, maxBreachAtr: 1.0 });
    const atrSeries = atr(series, 14);
    const sig = liquiditySweep.evaluate(series, { pair: "EUR/USD", atr: atrSeries, timeframe: "4h" }, params);

    expect(sig).not.toBeNull();
    expect(sig!.direction).toBe("SELL");
    expect(sig!.setup).toBe("pd-sweep");
    expect(sig!.entry).toBe(1.105);
    expect(sig!.structureLevel).toBe(1.107);
    expect(sig!.indicators.poolLevel).toBeCloseTo(pdh, 5);
  });

  it("ignores a pool that was already swept on an earlier bar the same day (single-use freshness)", () => {
    const prevBars = make4hSeries("2026-12-01T22:00:00Z", 6 * 13, 1.1, 0, 0.002);
    const pdh = 1.106;
    prevBars[prevBars.length - 1] = { ...prevBars[prevBars.length - 1], high: pdh };

    const t0 = prevBars[prevBars.length - 1].time + H4;
    const firstSweep: Candle = { time: t0, open: 1.104, high: 1.107, low: 1.102, close: 1.105 }; // consumes PDH
    const secondSweep: Candle = { time: t0 + H4, open: 1.104, high: 1.1075, low: 1.102, close: 1.1045 };
    const series = [...prevBars, firstSweep, secondSweep];

    const params = LiquiditySweepParams.parse({ usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: false, useFibLimit: false, reclaimBars: 1, maxBreachAtr: 1.0 });
    const sig = liquiditySweep.evaluate(series, { pair: "EUR/USD", atr: atr(series, 14), timeframe: "4h" }, params);
    expect(sig).toBeNull();
  });

  it("rejects breaches deeper than maxBreachAtr as breakouts", () => {
    const prevBars = make4hSeries("2026-12-01T22:00:00Z", 6 * 13, 1.1, 0, 0.002);
    prevBars[prevBars.length - 1] = { ...prevBars[prevBars.length - 1], high: 1.106 };
    const t0 = prevBars[prevBars.length - 1].time + H4;
    // ATR is ~0.004; poking 0.006 above PDH is ~1.5×ATR > maxBreachAtr (1.0).
    const breakoutBar: Candle = { time: t0, open: 1.104, high: 1.112, low: 1.102, close: 1.105 };
    const series = [...prevBars, breakoutBar];

    const params = LiquiditySweepParams.parse({ usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: false, useFibLimit: false, reclaimBars: 1, maxBreachAtr: 1.0 });
    expect(liquiditySweep.evaluate(series, { pair: "EUR/USD", atr: atr(series, 14), timeframe: "4h" }, params)).toBeNull();
  });

  it("supports multi-bar reclaim windows (reclaimBars = 2)", () => {
    const prevBars = make4hSeries("2026-12-01T22:00:00Z", 6 * 13, 1.1, 0, 0.002);
    prevBars[prevBars.length - 1] = { ...prevBars[prevBars.length - 1], low: 1.094 };
    const t0 = prevBars[prevBars.length - 1].time + H4;
    // Bar 1 pokes below PDL and closes BELOW it; Bar 2 closes back above PDL.
    const pokeBar: Candle = { time: t0, open: 1.096, high: 1.097, low: 1.0925, close: 1.0935 };
    const reclaimBar: Candle = { time: t0 + H4, open: 1.0935, high: 1.096, low: 1.093, close: 1.095 };
    const series = [...prevBars, pokeBar, reclaimBar];

    const p1 = LiquiditySweepParams.parse({ usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: false, useFibLimit: false, reclaimBars: 1, maxBreachAtr: 1.0 });
    const p2 = LiquiditySweepParams.parse({ usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: false, useFibLimit: false, reclaimBars: 2, maxBreachAtr: 1.0 });
    expect(liquiditySweep.evaluate(series, { pair: "EUR/USD", atr: atr(series, 14), timeframe: "4h" }, p1)).toBeNull();
    const sig = liquiditySweep.evaluate(series, { pair: "EUR/USD", atr: atr(series, 14), timeframe: "4h" }, p2);
    expect(sig?.direction).toBe("BUY");
    expect(sig?.structureLevel).toBe(1.0925);
  });

  it("blocks counter-trend sweeps when useTrendFilter is enabled and allows aligned ones", () => {
    // 65 days of rising 4h bars -> daily EMA 20 > EMA 50 ("up" bias).
    const up = make4hSeries("2026-09-01T22:00:00Z", 6 * 65, 1.05, 0.0002, 0.002);
    const last = up[up.length - 1];
    // Move to the start of a fresh forex day and take yesterday's high (SELL) vs low (BUY).
    const t0 = last.time + H4;
    const yestDayStart = up.length - 6;
    const pdh = Math.max(...up.slice(yestDayStart).map((b) => b.high));
    const pdl = Math.min(...up.slice(yestDayStart).map((b) => b.low));

    const sellSweep = [...up, { time: t0, open: pdh - 0.001, high: pdh + 0.001, low: pdh - 0.002, close: pdh - 0.0005 }];
    const buySweep = [...up, { time: t0, open: pdl + 0.001, high: pdl + 0.002, low: pdl - 0.001, close: pdl + 0.0005 }];

    const on = LiquiditySweepParams.parse({ usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: true, useFibLimit: false, reclaimBars: 1, biasFast: 20, biasSlow: 50 });
    const off = LiquiditySweepParams.parse({ usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: false, useFibLimit: false, reclaimBars: 1 });

    expect(liquiditySweep.evaluate(sellSweep, { pair: "EUR/USD", atr: atr(sellSweep, 14), timeframe: "4h" }, on)).toBeNull();
    expect(liquiditySweep.evaluate(sellSweep, { pair: "EUR/USD", atr: atr(sellSweep, 14), timeframe: "4h" }, off)?.direction).toBe("SELL");
    expect(liquiditySweep.evaluate(buySweep, { pair: "EUR/USD", atr: atr(buySweep, 14), timeframe: "4h" }, on)?.direction).toBe("BUY");
  });

  it("enforces XAU/USD decimals and SL/TP invariants through evaluate()", () => {
    const up = make4hSeries("2026-09-01T22:00:00Z", 6 * 65, 2500, 0.5, 8);
    const pdl = Math.min(...up.slice(up.length - 6).map((b) => b.low));
    const t0 = up[up.length - 1].time + H4;
    const series = [...up, { time: t0, open: pdl + 3, high: pdl + 6, low: pdl - 3, close: pdl + 2 }];

    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      strategy: "liquidity-sweep",
      timeframe: "4h",
      sessions: ["asia", "london", "newyork", "overlap"],
      risk: { atrPeriod: 14, atrBuffer: 1, rr1: 1.5, rr2: 2.5, minRR: 1.5, maxSpreadPctOfRisk: 10, expiryBars: 48 },
      params: {
        ...DEFAULT_SETTINGS.params,
        "liquidity-sweep": LiquiditySweepParams.parse({
          usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false,
          reclaimBars: 1, useTrendFilter: true, useFibLimit: false,
        }),
      },
    };
    const res = evaluate("XAU/USD", series, settings, "4h");
    expect(res.kind).toBe("signal");
    if (res.kind !== "signal") return;
    expect(checkInvariants(res.levels)).toBeNull();
    expect(Number(res.levels.stop_loss.toFixed(2))).toBe(res.levels.stop_loss);
    expect(Number(res.levels.take_profit_1.toFixed(2))).toBe(res.levels.take_profit_1);
  });

  it("returns null when all pools are disabled or biasFast >= biasSlow", () => {
    const bars = make4hSeries("2026-12-01T22:00:00Z", 80, 1.1, 0, 0.002);
    const none = LiquiditySweepParams.parse({ usePd: false, usePw: false, useAsia: false, useEq: false, useSwing: false });
    const badEma = LiquiditySweepParams.parse({ useTrendFilter: true, biasFast: 30, biasSlow: 20 });
    expect(liquiditySweep.evaluate(bars, { pair: "EUR/USD", atr: atr(bars, 14), timeframe: "4h" }, none)).toBeNull();
    expect(liquiditySweep.evaluate(bars, { pair: "EUR/USD", atr: atr(bars, 14), timeframe: "4h" }, badEma)).toBeNull();
  });

  it("returns null when opposing PDH and PDL both sweep on the same bar", () => {
    const prevBars = make4hSeries("2026-12-01T22:00:00Z", 6 * 13, 1.1, 0, 0.002);
    const pdh = 1.102;
    const pdl = 1.098;
    const t0 = prevBars[prevBars.length - 1].time + H4;
    // Outside bar sweeping both PDH and PDL while closing in the middle.
    const bothBar: Candle = { time: t0, open: 1.1, high: pdh + 0.0005, low: pdl - 0.0005, close: 1.1 };
    const series = [...prevBars, bothBar];
    const p = LiquiditySweepParams.parse({ usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: false, useFibLimit: false, reclaimBars: 1, maxBreachAtr: 1.0 });
    expect(liquiditySweep.evaluate(series, { pair: "EUR/USD", atr: atr(series, 14), timeframe: "4h" }, p)).toBeNull();
  });

  it("posts a 50% Fib limit order on the last closed candle and keeps the full sweep extreme as SL", () => {
    const prevBars = make4hSeries("2026-12-01T22:00:00Z", 6 * 13, 1.1, 0, 0.002);
    prevBars[prevBars.length - 1] = { ...prevBars[prevBars.length - 1], low: 1.094 };
    const t0 = prevBars[prevBars.length - 1].time + H4;
    // Bar 1 pokes below PDL to 1.0920 and closes below; Bar 2 closes strongly at 1.0955 (> its 50% midpoint 1.0944).
    const pokeBar: Candle = { time: t0, open: 1.095, high: 1.096, low: 1.092, close: 1.0935 };
    const reclaimBar: Candle = { time: t0 + H4, open: 1.0935, high: 1.0958, low: 1.093, close: 1.0955 };
    const series = [...prevBars, pokeBar, reclaimBar];

    const p = LiquiditySweepParams.parse({
      usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false,
      reclaimBars: 2, maxBreachAtr: 1.0, useTrendFilter: false, useFibLimit: true, limitExpiryBars: 6,
    });
    const sig = liquiditySweep.evaluate(series, { pair: "EUR/USD", atr: atr(series, 14), timeframe: "4h" }, p);
    expect(sig).not.toBeNull();
    expect(sig!.direction).toBe("BUY");
    expect(sig!.order).toBe("limit");
    expect(sig!.validUntilBars).toBe(6);
    expect(sig!.entry).toBeCloseTo((1.0958 + 1.093) / 2, 5); // 50% of last closed candle
    expect(sig!.structureLevel).toBe(1.092); // full sweep extreme across bar 1 & bar 2
  });

  it("skips a 50% Fib limit when the candle closes on the wrong side of its midpoint", () => {
    const prevBars = make4hSeries("2026-12-01T22:00:00Z", 6 * 13, 1.1, 0, 0.002);
    prevBars[prevBars.length - 1] = { ...prevBars[prevBars.length - 1], high: 1.106 };
    const t0 = prevBars[prevBars.length - 1].time + H4;
    // SELL sweep closes barely below PDH at 1.1055, which is ABOVE the candle's 50% midpoint (1.1045).
    const weakClose: Candle = { time: t0, open: 1.102, high: 1.107, low: 1.102, close: 1.1055 };
    const series = [...prevBars, weakClose];

    const p = LiquiditySweepParams.parse({
      usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false,
      reclaimBars: 1, maxBreachAtr: 1.0, useTrendFilter: false, useFibLimit: true,
    });
    expect(liquiditySweep.evaluate(series, { pair: "EUR/USD", atr: atr(series, 14), timeframe: "4h" }, p)).toBeNull();
  });

  it("risk layer rejects a limit entry not on the pullback side of close", () => {
    const bars = make4hSeries("2026-12-14T10:00:00Z", 20, 1.1, 0, 0.001);
    const res = applyRisk(
      { direction: "SELL", entry: 1.099, structureLevel: 1.102, confluence: 0.6, notes: [], indicators: {}, setup: "pd-sweep", order: "limit" },
      { pair: "EUR/USD", candles: bars, atr: 0.001, closeTime: bars.at(-1)!.time + H4, risk: DEFAULT_SETTINGS.risk, sessions: ["asia", "london", "newyork", "overlap"], blockWeekend: false },
    );
    expect(res).toEqual({ ok: false, reason: "limit-wrong-side" });
  });

  it("tracker cancels unfilled pullback limits at valid_until but lets filled ones run to SL/TP/expiryBars", () => {
    const until = sec("2026-12-15T14:00:00Z");
    const pending: Signal = {
      id: "lim", pair: "EUR/USD", timeframe: "1h", strategy: "liquidity-sweep", setup: "pd-sweep", direction: "BUY",
      entry: 1.1, stop_loss: 1.098, take_profit_1: 1.104, take_profit_2: 1.106, rr_ratio: 2, atr: 0.001,
      session: "london", confidence_score: 0.6, confidence_reason: "", reason_source: "template", indicators: {},
      created_at: "2026-12-15T08:00:00.000Z", bar_time: sec("2026-12-15T07:00:00Z"), status: "pending", active: true,
      closed_at: null, result_r: null, bars_open: 0, feed: "twelvedata", order: "limit",
      valid_until: new Date(until * 1000).toISOString(), close_at_valid_until: false, filled_at: null, setup_key: "k",
    };

    // Unfilled past valid_until -> cancelled.
    const unfilled = updateSignal(pending, { high: 1.102, low: 1.1005, close: 1.101, time: until, start: until - 3600, isBarClose: true }, 48)!;
    expect([unfilled.status, unfilled.active, unfilled.result_r]).toEqual(["cancelled", false, null]);

    // Filled before valid_until, then crosses valid_until -> stays open instead of force-closing!
    const filled = updateSignal(pending, { high: 1.101, low: 1.0998, close: 1.1005, time: sec("2026-12-15T09:00:00Z"), start: sec("2026-12-15T08:00:00Z"), isBarClose: true }, 48)!;
    expect(filled.status).toBe("open");
    const past = updateSignal(filled, { high: 1.102, low: 1.0995, close: 1.101, time: until, start: until - 3600, isBarClose: true }, 48)!;
    expect([past.status, past.active]).toEqual(["open", true]);
    const hitTp2 = updateSignal(past, { high: 1.1065, low: 1.101, close: 1.106, time: until + 3600, start: until, isBarClose: true }, 48)!;
    expect([hitTp2.status, hitTp2.result_r, hitTp2.active]).toEqual(["tp2", 3, false]);
  });
});
