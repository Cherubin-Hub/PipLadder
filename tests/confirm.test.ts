import { describe, expect, it } from "vitest";
import { confirmFrom, coveredByConfirm, needsConfirmBars, replayConfirm } from "@/lib/engine/confirm";
import type { Signal } from "@/lib/engine/schema";
import { updateSignal } from "@/lib/engine/tracker";
import type { Candle } from "@/lib/engine/types";

const T = Date.parse("2026-12-15T10:00:00Z") / 1000;
const Q = 900;

/** SELL waiting at 1.1000, stop 1.1020 (20 pips), targets 1.0960 and 1.0940. */
const pending: Signal = {
  id: "s", pair: "EUR/USD", timeframe: "1h", strategy: "liquidity-sweep", setup: "pd-sweep", direction: "SELL",
  entry: 1.1, stop_loss: 1.102, take_profit_1: 1.096, take_profit_2: 1.094, rr_ratio: 2, atr: 0.001, session: "london",
  confidence_score: 0.6, confidence_reason: "", reason_source: "template", indicators: {},
  created_at: new Date(T * 1000).toISOString(), bar_time: T - 3600, status: "pending", active: true, closed_at: null,
  result_r: null, scoring: "half", bars_open: 0, confirm_tf: "15min", ltf_until: null, feed: "twelvedata", order: "limit",
  valid_until: new Date((T + 12 * 3600) * 1000).toISOString(), close_at_valid_until: false, filled_at: null, setup_key: null,
};
const bars = (list: [number, number, number, number][], from = T): Candle[] =>
  list.map(([open, high, low, close], i) => ({ time: from + i * Q, open, high, low, close }));

const below: [number, number, number, number] = [1.0985, 1.099, 1.098, 1.0988];
const touchUp: [number, number, number, number] = [1.0988, 1.1003, 1.0987, 1.1002]; // reaches the level, closes above it
const reject: [number, number, number, number] = [1.1002, 1.1006, 1.0988, 1.099]; // trades at the level, closes back below

describe("15-minute entry confirmation", () => {
  it("does not enter on a touch, only on a candle that rejects the level", () => {
    const touched = replayConfirm(pending, bars([below, touchUp]), 48);
    expect(touched.status).toBe("pending");
    expect(touched.ltf_until).toBe(T + 2 * Q);

    const s = replayConfirm(touched, bars([below, touchUp, reject]), 48);
    expect(s).toMatchObject({ status: "open", entry: 1.099, stop_loss: 1.102, filled_at: new Date((T + 3 * Q) * 1000).toISOString() });
    // 30 pips of risk from the real entry: 1:2 and 1:3.
    expect(s.take_profit_1).toBeCloseTo(1.093, 5);
    expect(s.take_profit_2).toBeCloseTo(1.09, 5);
  });

  it("needs the candle to close in the trade's direction", () => {
    const risingUnderLevel: [number, number, number, number] = [1.0985, 1.1002, 1.0984, 1.0995];
    expect(replayConfirm(pending, bars([risingUnderLevel]), 48).status).toBe("pending");
  });

  it("mirrors for BUY", () => {
    const flip = (x: number) => Math.round((2.2 - x) * 1e5) / 1e5;
    const buy: Signal = { ...pending, direction: "BUY", entry: 1.1, stop_loss: 1.098, take_profit_1: 1.104, take_profit_2: 1.106 };
    const up = bars([touchUp, reject]).map((b) => ({ time: b.time, open: flip(b.open), high: flip(b.low), low: flip(b.high), close: flip(b.close) }));
    const s = replayConfirm(buy, up, 48);
    expect(s).toMatchObject({ status: "open", entry: 1.101 });
    expect(s.take_profit_1).toBeCloseTo(1.107, 5);
    expect(s.take_profit_2).toBeCloseTo(1.11, 5);
  });

  it("cancels when the structure breaks, TP1 is reached first, or time runs out", () => {
    const cancelled = { status: "cancelled", active: false, result_r: null };
    expect(replayConfirm(pending, bars([[1.0988, 1.1021, 1.0987, 1.099]]), 48)).toMatchObject(cancelled);
    expect(replayConfirm(pending, bars([[1.0985, 1.0986, 1.0959, 1.0965]]), 48)).toMatchObject(cancelled);
    expect(replayConfirm({ ...pending, valid_until: new Date((T + 2 * Q) * 1000).toISOString() }, bars([below, below]), 48)).toMatchObject(cancelled);
    // First candle after a gap that outlived the order.
    expect(replayConfirm(pending, bars([reject], T + 60 * 3600), 48)).toMatchObject(cancelled);
  });

  it("is never filled by chart candles or ticks", () => {
    expect(updateSignal(pending, { high: 1.1005, low: 1.0985, close: 1.099, time: T + 60, isBarClose: false }, 48)).toBeNull();
    expect(coveredByConfirm(pending, T)).toBe(true);
  });

  it("tracks the rest of the hour on 15-minute candles, then hands over to chart candles", () => {
    const mid = replayConfirm(pending, bars([touchUp, reject]), 48); // confirmed at 10:30
    expect(needsConfirmBars(mid)).toBe(true);
    expect(coveredByConfirm(mid, T)).toBe(true); // the 10:00 candle holds prices from before the entry

    const done = replayConfirm(mid, bars([touchUp, reject, below, below]), 48);
    expect(done).toMatchObject({ status: "open", ltf_until: T + 3600, bars_open: 1 });
    expect(needsConfirmBars(done)).toBe(false);
    expect(coveredByConfirm(done, T)).toBe(true);
    expect(coveredByConfirm(done, T + 3600)).toBe(false);
    expect(replayConfirm(done, bars([below], T + 3600), 48)).toBe(done);
  });

  it("counts a stop hit later in the same hour", () => {
    const s = replayConfirm(pending, bars([touchUp, reject, [1.099, 1.1025, 1.0989, 1.1015]]), 48);
    expect(s).toMatchObject({ status: "sl", active: false, result_r: -1 });
  });

  it("gives the same result in one pass or in steps, and leaves later hours to chart candles", () => {
    const all = bars([below, touchUp, reject, below, below, below, below, below, below]);
    let steps = pending;
    for (let i = 1; i <= all.length; i++) steps = replayConfirm(steps, all.slice(0, i), 48);
    const once = replayConfirm(pending, all, 48);
    expect(steps).toMatchObject({ status: "open", entry: once.entry, ltf_until: T + 3600 });
    expect(once.ltf_until).toBe(T + 2 * 3600); // catching up may cover every finished hour
    expect(confirmFrom(once) % 3600).toBe(0);
  });

  it("does nothing for ordinary limit orders", () => {
    const plain: Signal = { ...pending, confirm_tf: null };
    expect(replayConfirm(plain, bars([reject]), 48)).toBe(plain);
    expect(coveredByConfirm(plain, T)).toBe(false);
  });
});
