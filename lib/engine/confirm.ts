import { instrument, roundPrice } from "./pips";
import { checkInvariants } from "./risk";
import type { Signal } from "./schema";
import { cancel, updateSignal } from "./tracker";
import { TF_SECONDS, type Candle } from "./types";

/**
 * 15-minute entry confirmation (pure; shared by the live engine, the scan and the backtest).
 *
 * A signal with `confirm_tf` is not filled when price touches its entry level. It waits for a
 * 15-minute candle that trades at the level and closes back on the trade's side of it, in the
 * trade's direction. The trade then enters at that candle's close: the stop stays beyond the
 * sweep, and both targets are measured again from the real entry.
 *
 * The setup is cancelled if price first reaches the stop (the structure is invalid) or TP1
 * (the move left without us), or if the order runs out of time.
 *
 * The confirmation usually lands in the middle of a chart candle. That candle also holds
 * prices from before the entry, so it can't be used to track the trade: 15-minute candles do
 * that until the next chart candle opens. `ltf_until` is the time they are processed up to.
 */

export const CONFIRM_TF = "15min" as const;
export const CONFIRM_SECONDS = TF_SECONDS[CONFIRM_TF];

/** Waiting for confirmation, or confirmed part-way through a chart candle. */
export function needsConfirmBars(s: Signal): boolean {
  if (!s.active || !s.confirm_tf) return false;
  return s.status === "pending" || (s.ltf_until ?? 0) % TF_SECONDS[s.timeframe] !== 0;
}

/** Open time of the first 15-minute candle still to be processed (unix sec). */
export const confirmFrom = (s: Signal): number => s.ltf_until ?? Date.parse(s.created_at) / 1000;

/** True when the chart candle opening at `barTime` must not track this signal (15-minute candles do). */
export const coveredByConfirm = (s: Signal, barTime: number): boolean =>
  !!s.confirm_tf && (needsConfirmBars(s) || barTime < (s.ltf_until ?? 0));

/** Apply closed 15-minute candles (oldest first). Returns the same object if nothing was new. */
export function replayConfirm(sig: Signal, bars: Candle[], expiryBars: number): Signal {
  if (!needsConfirmBars(sig) || !bars.length) return sig;
  const tfSec = TF_SECONDS[sig.timeframe];
  // The last chart candle these bars complete. Later ones are left to the chart candles.
  const boundary = Math.floor((bars[bars.length - 1].time + CONFIRM_SECONDS) / tfSec) * tfSec;
  let s = sig;
  for (const bar of bars) {
    if (!s.active) break;
    if (bar.time < confirmFrom(s)) continue;
    const end = bar.time + CONFIRM_SECONDS;
    if (s.status === "pending") {
      s = confirmStep(s, bar, end);
    } else {
      if (end > boundary && !needsConfirmBars(s)) break;
      const range = { high: bar.high, low: bar.low, close: bar.close, time: end, start: bar.time, isBarClose: end % tfSec === 0 };
      s = updateSignal(s, range, expiryBars) ?? s;
    }
    s = { ...s, ltf_until: end };
  }
  return s;
}

function confirmStep(s: Signal, bar: Candle, end: number): Signal {
  const at = new Date(end * 1000).toISOString();
  const buy = s.direction === "BUY";
  const until = s.valid_until ? Date.parse(s.valid_until) / 1000 : Infinity;
  if (bar.time >= until) return cancel(s, at);
  if (buy ? bar.low <= s.stop_loss : bar.high >= s.stop_loss) return cancel(s, at);
  if (buy ? bar.high >= s.take_profit_1 : bar.low <= s.take_profit_1) return cancel(s, at);

  const touched = buy ? bar.low <= s.entry : bar.high >= s.entry;
  const rejected = buy ? bar.close > s.entry && bar.close > bar.open : bar.close < s.entry && bar.close < bar.open;
  if (!touched || !rejected) return end >= until ? cancel(s, at) : s;

  const oldRisk = Math.abs(s.entry - s.stop_loss);
  const rr2 = Math.round((Math.abs(s.take_profit_2 - s.entry) / oldRisk) * 100) / 100;
  const entry = roundPrice(s.pair, bar.close);
  const risk = Math.abs(entry - s.stop_loss);
  const target = (rr: number) => roundPrice(s.pair, buy ? entry + rr * risk : entry - rr * risk);
  const filled: Signal = { ...s, status: "open", filled_at: at, entry, take_profit_1: target(s.rr_ratio), take_profit_2: target(rr2) };
  return risk < instrument(s.pair).pipSize || checkInvariants(filled) ? cancel(s, at) : filled;
}
