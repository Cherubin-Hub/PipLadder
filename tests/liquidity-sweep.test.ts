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
    expect([hitTp2.status, hitTp2.result_r, hitTp2.active]).toEqual(["tp2", 2.5, false]);
  });
});

describe("liquidity-sweep with a structure break", () => {
  const T0 = sec("2026-12-14T22:00:00Z"); // first bar of a new forex day
  const base = { usePd: true, usePw: false, useAsia: false, useEq: false, useSwing: false, useTrendFilter: false, reclaimBars: 1, useStructureBreak: true };
  const params = (o: Partial<LiquiditySweepParams> = {}) => LiquiditySweepParams.parse({ ...base, ...o });
  const H1 = 3600;

  /** Quiet 1h bars with yesterday's high at 1.1060 and today: swing low 1.0980, sweep to 1.1070, then `after`. */
  function sellSeries(after: Omit<Candle, "time">[]): Candle[] {
    const quiet = Array.from({ length: 24 * 8 }, () => ({ open: 1.1, high: 1.102, low: 1.099, close: 1.1 }));
    quiet[quiet.length - 12] = { open: 1.1, high: 1.106, low: 1.0995, close: 1.101 }; // PDH
    const today = [
      { open: 1.1, high: 1.101, low: 1.0992, close: 1.1002 },
      { open: 1.1002, high: 1.1012, low: 1.0991, close: 1.1 },
      { open: 1.1, high: 1.1005, low: 1.098, close: 1.0995 }, // swing low
      { open: 1.0995, high: 1.1025, low: 1.0993, close: 1.102 },
      { open: 1.102, high: 1.1045, low: 1.1015, close: 1.104 },
      { open: 1.104, high: 1.107, low: 1.1035, close: 1.105 }, // sweeps 1.1060, closes back below
      ...after,
    ];
    return [...quiet, ...today].map((b, i) => ({ ...b, time: T0 + (i - quiet.length) * H1 }));
  }
  const drift = { open: 1.105, high: 1.1055, low: 1.102, close: 1.1025 };
  const breakBar = { open: 1.1025, high: 1.103, low: 1.0965, close: 1.097 }; // closes below 1.0980
  const run = (c: Candle[], p: LiquiditySweepParams) => liquiditySweep.evaluate(c, { pair: "EUR/USD", atr: atr(c, 14), timeframe: "1h" }, p);
  /** The same prices upside down, so a SELL setup becomes a BUY setup. */
  const flip = (c: Candle[]) => c.map((b) => ({ time: b.time, open: 2.2 - b.open, high: 2.2 - b.low, low: 2.2 - b.high, close: 2.2 - b.close }));

  it("waits for the break, then posts a limit at 50% of the whole move (SELL)", () => {
    expect(run(sellSeries([]), params())).toBeNull(); // the sweep alone is not enough
    expect(run(sellSeries([drift]), params())).toBeNull();
    const sig = run(sellSeries([drift, breakBar]), params())!;
    expect(sig).toMatchObject({ direction: "SELL", setup: "pd-sweep", order: "limit" });
    expect(sig.structureLevel).toBe(1.107); // stop goes past the sweep extreme
    expect(sig.entry).toBeCloseTo((1.107 + 1.0965) / 2, 6);
    expect(sig.indicators.structureBreak).toBe(1.098);
  });

  it("mirrors for BUY", () => {
    const sig = run(flip(sellSeries([drift, breakBar])), params())!;
    expect(sig.direction).toBe("BUY");
    expect(sig.structureLevel).toBeCloseTo(2.2 - 1.107, 6);
    expect(sig.entry).toBeCloseTo(2.2 - (1.107 + 1.0965) / 2, 6);
  });

  it("fires once: later closes below the same swing do not repeat it", () => {
    const next = { open: 1.097, high: 1.0975, low: 1.092, close: 1.0925 };
    expect(run(sellSeries([drift, breakBar, next]), params())).toBeNull();
  });

  it("drops the sweep when price trades past its extreme before the break", () => {
    const spike = { open: 1.105, high: 1.1075, low: 1.102, close: 1.1025 };
    expect(run(sellSeries([spike, breakBar]), params())).toBeNull();
  });

  it("drops the sweep when the break comes after the window", () => {
    expect(run(sellSeries([drift, breakBar]), params({ breakBars: 1 }))).toBeNull();
    expect(run(sellSeries([drift, breakBar]), params({ breakBars: 2 }))).not.toBeNull();
  });

  it("needs one strong candle in the move, unless the check is off", () => {
    expect(run(sellSeries([drift, breakBar]), params({ minDisplacementAtr: 3 }))).toBeNull();
    expect(run(sellSeries([drift, breakBar]), params({ minDisplacementAtr: 0 }))).not.toBeNull();
  });

  it("enters at the close of the break when the 50% limit is off", () => {
    expect(run(sellSeries([drift, breakBar]), params({ useFibLimit: false }))).toMatchObject({ entry: 1.097, order: "market", structureLevel: 1.107 });
  });

  it("never uses candles after the break (no repainting)", () => {
    const c = sellSeries([drift, breakBar]);
    const later = [...c, { time: c.at(-1)!.time + H1, open: 1.097, high: 1.12, low: 1.08, close: 1.1 }];
    expect(run(later.slice(0, -1), params())).toEqual(run(c, params()));
  });

  it("is off by default, so settings saved earlier keep their rules", () => {
    expect(LiquiditySweepParams.parse({})).toMatchObject({ useStructureBreak: false, useSessions: false, useConfirm15m: false });
  });

  it("asks for a 15-minute confirmation on 1h and 30min charts only, and only with the 50% entry", () => {
    const c = sellSeries([drift, breakBar]);
    expect(run(c, params({ useConfirm15m: true }))?.confirm).toBe("15min");
    expect(run(c, params())?.confirm).toBeUndefined();
    expect(run(c, params({ useConfirm15m: true, useFibLimit: false }))?.confirm).toBeUndefined();
    const on4h = liquiditySweep.evaluate(c, { pair: "EUR/USD", atr: atr(c, 14), timeframe: "4h" }, params({ useConfirm15m: true, useStructureBreak: false }));
    expect(on4h?.confirm).toBeUndefined();
  });

  it("sweeps the last finished London session's high, not one still forming", () => {
    // 1h bars from Mon 14 Dec 00:00 UTC (winter: London session is 07:00–16:00 UTC).
    const start = sec("2026-12-07T00:00:00Z");
    const quiet: Candle[] = Array.from({ length: 24 * 7 + 17 }, (_, i) => ({ time: start + i * H1, open: 1.1, high: 1.101, low: 1.099, close: 1.1 }));
    const at = (iso: string) => quiet.findIndex((b) => b.time === sec(iso));
    quiet[at("2026-12-14T10:00:00Z")].high = 1.103; // London high
    const sweep = { open: 1.102, high: 1.1035, low: 1.1005, close: 1.101 };
    const only = LiquiditySweepParams.parse({ usePd: false, usePw: false, useAsia: false, useEq: false, useSwing: false, useSessions: true, useFibLimit: false, reclaimBars: 1 });

    const after = [...quiet, { ...sweep, time: quiet.at(-1)!.time + H1 }]; // 17:00, London has closed
    const sig = run(after, only);
    expect(sig).toMatchObject({ direction: "SELL", setup: "london-sweep" });
    expect(sig!.indicators.poolLevel).toBe(1.103);

    const during = [...quiet.slice(0, at("2026-12-14T12:00:00Z")), { ...sweep, time: sec("2026-12-14T12:00:00Z") }];
    expect(run(during, only)?.indicators.poolLevel).not.toBe(1.103);
  });

  it("gives valid 1:2 and 1:3 levels through evaluate()", () => {
    const c = sellSeries([drift, breakBar]);
    const settings: Settings = {
      ...DEFAULT_SETTINGS, strategy: "liquidity-sweep", timeframe: "1h", sessions: ["asia", "london", "newyork", "overlap"],
      risk: { atrPeriod: 14, atrBuffer: 0.1, rr1: 2, rr2: 3, minRR: 2, maxSpreadPctOfRisk: 10, expiryBars: 48 },
      params: { ...DEFAULT_SETTINGS.params, "liquidity-sweep": params() },
    };
    const res = evaluate("EUR/USD", c, settings);
    expect(res.kind).toBe("signal");
    if (res.kind !== "signal") return;
    const l = res.levels;
    const risk = l.stop_loss - l.entry;
    expect(checkInvariants(l)).toBeNull();
    expect(l.stop_loss).toBeGreaterThan(1.107);
    expect((l.entry - l.take_profit_1) / risk).toBeCloseTo(2, 2);
    expect((l.entry - l.take_profit_2) / risk).toBeCloseTo(3, 2);
  });
});
