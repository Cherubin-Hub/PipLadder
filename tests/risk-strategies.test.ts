import { describe, expect, it } from "vitest";
import { evaluate } from "@/lib/engine/evaluate";
import { applyRisk, checkInvariants } from "@/lib/engine/risk";
import { DEFAULT_SETTINGS, STRATEGY_IDS, type Settings, type Signal } from "@/lib/engine/schema";
import { restateResult, updateSignal } from "@/lib/engine/tracker";
import { TF_SECONDS, type Candle, type RawSignal } from "@/lib/engine/types";
import { SyntheticMarket } from "@/lib/market/synthetic";

// Monday 2026-12-14 13:00 UTC: London/NY overlap.
const OVERLAP = Date.UTC(2026, 11, 14, 13, 0) / 1000;
const flat = (n: number, price = 1.1, t0 = OVERLAP - n * 900): Candle[] =>
  Array.from({ length: n }, (_, i) => ({ time: t0 + i * 900, open: price, high: price + 0.0005, low: price - 0.0005, close: price }));

const baseCtx = (candles: Candle[], overrides: Partial<Parameters<typeof applyRisk>[1]> = {}) => ({
  pair: "EUR/USD",
  candles,
  atr: 0.001,
  closeTime: OVERLAP,
  risk: DEFAULT_SETTINGS.risk,
  sessions: DEFAULT_SETTINGS.sessions,
  blockWeekend: true,
  ...overrides,
});
const raw = (direction: "BUY" | "SELL", entry: number, structureLevel: number): RawSignal => ({
  direction, entry, structureLevel, confluence: 0.6, notes: [], indicators: {}, setup: "test",
});

describe("risk layer", () => {
  it("places BUY SL below entry and TPs above at rr1/rr2", () => {
    const r = applyRisk(raw("BUY", 1.1, 1.0985), baseCtx(flat(20)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // SL = 1.0985 − 1.5 × 0.001 = 1.0970 → risk 0.0030
    expect(r.levels.stop_loss).toBeCloseTo(1.097, 5);
    expect(r.levels.take_profit_1).toBeCloseTo(1.106, 5);
    expect(r.levels.take_profit_2).toBeCloseTo(1.109, 5);
    expect(r.levels.rr_ratio).toBe(2);
  });

  it("places SELL SL above entry and TPs below", () => {
    const r = applyRisk(raw("SELL", 1.1, 1.1015), baseCtx(flat(20)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.levels.stop_loss).toBeGreaterThan(1.1);
    expect(r.levels.take_profit_1).toBeLessThan(1.1);
    expect(r.levels.take_profit_2).toBeLessThan(r.levels.take_profit_1);
  });

  it("rounds JPY levels to 3 decimals", () => {
    const c = flat(20, 151.2).map((b) => ({ ...b, high: b.close + 0.05, low: b.close - 0.05 }));
    const r = applyRisk(raw("BUY", 151.2, 151.0), { ...baseCtx(c), pair: "USD/JPY", atr: 0.1 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.levels.stop_loss).toBe(150.85);
    expect(Number(r.levels.take_profit_1.toFixed(3))).toBe(r.levels.take_profit_1);
  });

  it("rejects when R:R is below the minimum", () => {
    const r = applyRisk(raw("BUY", 1.1, 1.0985), baseCtx(flat(20), { risk: { ...DEFAULT_SETTINGS.risk, rr1: 1.5, minRR: 2 } }));
    expect(r).toEqual({ ok: false, reason: expect.stringContaining("rr") });
  });

  it("rejects off-session and weekend signals", () => {
    const asia = Date.UTC(2026, 11, 14, 2, 0) / 1000;
    expect(applyRisk(raw("BUY", 1.1, 1.0985), baseCtx(flat(20), { closeTime: asia })).ok).toBe(false);
    const sat = Date.UTC(2026, 11, 12, 12, 0) / 1000;
    expect(applyRisk(raw("BUY", 1.1, 1.0985), baseCtx(flat(20), { closeTime: sat }))).toEqual({ ok: false, reason: "weekend" });
  });

  it("rejects when spread is too wide relative to the stop", () => {
    const tight = flat(20).map((b) => ({ ...b, high: b.close + 0.00001, low: b.close - 0.00001 }));
    const r = applyRisk(raw("BUY", 1.1, 1.0999), baseCtx(tight, { atr: 0.0001, spread: 0.0002 }));
    expect(r).toEqual({ ok: false, reason: "spread-too-wide" });
  });

  it("rejects a structure level on the wrong side of entry", () => {
    const r = applyRisk(raw("BUY", 1.1, 1.2), baseCtx(flat(20)));
    expect(r.ok).toBe(false);
  });

  it("invariant checker catches inverted levels", () => {
    expect(checkInvariants({ direction: "BUY", entry: 1, stop_loss: 1.1, take_profit_1: 1.2, take_profit_2: 1.3 })).not.toBeNull();
    expect(checkInvariants({ direction: "SELL", entry: 1, stop_loss: 1.1, take_profit_1: 0.9, take_profit_2: 0.8 })).toBeNull();
  });
});

/** Replay a synthetic market bar-by-bar through the real evaluate() path. */
function replay(strategy: Settings["strategy"], pair: string, bars = 3000) {
  const tfName = strategy === "liquidity-sweep" ? "4h" : "15min";
  const settings: Settings = { ...DEFAULT_SETTINGS, strategy, timeframe: tfName, sessions: ["asia", "london", "newyork", "overlap"], blockWeekend: false };
  const tf = TF_SECONDS[tfName];
  const m = new SyntheticMarket(pair, 42);
  const all = m.history(bars, OVERLAP, tf);
  const signals = [];
  for (let i = 200; i < all.length; i++) {
    const res = evaluate(pair, all.slice(Math.max(0, i - 400), i + 1), settings);
    if (res.kind === "signal") signals.push(res);
  }
  return signals;
}

describe("strategies on replayed data", () => {
  for (const id of STRATEGY_IDS) {
    for (const pair of ["EUR/USD", "USD/JPY"]) {
      it(`${id} on ${pair} produces valid signals`, () => {
        const sigs = replay(id, pair);
        expect(sigs.length).toBeGreaterThan(0);
        for (const s of sigs) {
          expect(checkInvariants(s.levels)).toBeNull();
          expect(s.levels.rr_ratio).toBeGreaterThanOrEqual(DEFAULT_SETTINGS.risk.minRR);
          expect(s.confidence).toBeGreaterThanOrEqual(0);
          expect(s.confidence).toBeLessThanOrEqual(1);
        }
      });
    }
  }

  it("is deterministic (no repainting): same input → same output", () => {
    expect(replay("smc", "EUR/USD", 1200)).toEqual(replay("smc", "EUR/USD", 1200));
  });
});

describe("tracker", () => {
  const sig: Signal = {
    id: "t", pair: "EUR/USD", timeframe: "15min", strategy: "ema-rsi", setup: "x", direction: "BUY",
    entry: 1.1, stop_loss: 1.097, take_profit_1: 1.106, take_profit_2: 1.109, rr_ratio: 2, atr: 0.001,
    session: "london", confidence_score: 0.5, confidence_reason: "", reason_source: "template", indicators: {},
    created_at: "", bar_time: 0, status: "open", active: true, closed_at: null, result_r: null, bars_open: 0, feed: "demo", order: "market", valid_until: null, close_at_valid_until: true, filled_at: null, setup_key: null,
  };
  const bar = (high: number, low: number, close = (high + low) / 2) => ({ high, low, close, time: OVERLAP, isBarClose: true });

  it("SL hit → -1R", () => {
    expect(updateSignal(sig, bar(1.1005, 1.0965), 48)).toMatchObject({ status: "sl", active: false, result_r: -1 });
  });
  it("SL and TP in the same bar → assumes SL", () => {
    expect(updateSignal(sig, bar(1.11, 1.096), 48)?.status).toBe("sl");
  });
  it("TP1 then breakeven → half banked at 2R, half at entry: +1R", () => {
    const a = updateSignal(sig, bar(1.1065, 1.1), 48)!;
    expect(a).toMatchObject({ status: "tp1", active: true, result_r: 1 });
    expect(updateSignal(a, bar(1.102, 1.0995), 48)).toMatchObject({ status: "tp1", active: false, result_r: 1 });
  });
  it("TP2 → half at 2R, half at 3R: +2.5R, in one bar or after TP1", () => {
    expect(updateSignal(sig, bar(1.1095, 1.0995), 48)).toMatchObject({ status: "tp2", result_r: 2.5 });
    const a = updateSignal(sig, bar(1.1065, 1.1), 48)!;
    expect(updateSignal(a, bar(1.1095, 1.105), 48)).toMatchObject({ status: "tp2", active: false, result_r: 2.5 });
  });
  it("a runner that expires counts its half at the last close", () => {
    const a = { ...updateSignal(sig, bar(1.1065, 1.1), 48)!, bars_open: 47 };
    // Last close is 1.5R above entry: half of 2R plus half of 1.5R.
    expect(updateSignal(a, bar(1.105, 1.104, 1.1045), 48)).toMatchObject({ status: "tp1", active: false, result_r: 1.75 });
  });
  it("mirrors for SELL trades", () => {
    const sell: Signal = { ...sig, direction: "SELL", stop_loss: 1.103, take_profit_1: 1.094, take_profit_2: 1.091 };
    const a = updateSignal(sell, bar(1.1, 1.0935), 48)!;
    expect(updateSignal(a, bar(1.1005, 1.098), 48)).toMatchObject({ status: "tp1", active: false, result_r: 1 });
    expect(updateSignal(a, bar(1.095, 1.0905), 48)).toMatchObject({ status: "tp2", result_r: 2.5 });
  });
  it("restates results stored under the old full-position rule, once", () => {
    const old = (status: Signal["status"], result_r: number | null): Signal => ({ ...sig, active: false, status, result_r });
    expect(restateResult(old("tp1", 2)).result_r).toBe(1);
    expect(restateResult(old("tp2", 3)).result_r).toBe(2.5);
    expect(restateResult(restateResult(old("tp2", 3))).result_r).toBe(2.5);
    for (const s of [old("sl", -1), old("expired", 0.4), old("cancelled", null)]) expect(restateResult(s)).toBe(s);
    const current = updateSignal(updateSignal(sig, bar(1.1065, 1.1), 48)!, bar(1.1095, 1.105), 48)!;
    expect(restateResult(current)).toBe(current);
  });
  it("expires after N bars marked to market", () => {
    const e = updateSignal({ ...sig, bars_open: 47 }, bar(1.1016, 1.1, 1.1015), 48)!;
    expect(e).toMatchObject({ status: "expired", active: false, result_r: 0.5 });
  });
});

describe("signal feed tag", async () => {
  const { SignalSchema } = await import("@/lib/engine/schema");
  const base = {
    id: "x", pair: "EUR/USD", timeframe: "15min", strategy: "sr", setup: "rejection", direction: "BUY",
    entry: 1.1, stop_loss: 1.09, take_profit_1: 1.12, take_profit_2: 1.13, rr_ratio: 2, atr: 0.001,
    session: "london", confidence_score: 0.6, confidence_reason: "r", reason_source: "template", indicators: {},
    created_at: "2026-12-15T08:00:00.000Z", bar_time: 1, status: "open", active: true, closed_at: null, result_r: null, bars_open: 0,
  };
  it("treats signals stored before the tag existed as demo", () => {
    expect(SignalSchema.parse(base).feed).toBe("demo");
  });
  it("keeps a live tag and rejects unknown feeds", () => {
    expect(SignalSchema.parse({ ...base, feed: "twelvedata" }).feed).toBe("twelvedata");
    expect(SignalSchema.safeParse({ ...base, feed: "other" }).success).toBe(false);
  });
});
