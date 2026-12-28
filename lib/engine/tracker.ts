import type { Signal } from "./schema";
import { TF_SECONDS } from "./types";

/**
 * Outcome rules (kept deliberately simple and conservative):
 * - pending (limit order): fills when price touches entry. If price reaches TP1 first, or
 *   the order outlives `valid_until`, it is cancelled (not a trade). A bar that fills the
 *   order AND touches the stop counts as a loss; a target on the fill bar is not counted.
 *   With `confirm_tf` a touch is not enough: see confirm.ts.
 * - open: SL hit → "sl" (−1R). TP1 hit → "tp1": half the position closes there, and the other
 *   half stays active as a runner with the stop moved to entry (breakeven).
 * - tp1 runner: back to entry → closed as "tp1". TP2 hit → "tp2".
 * - A trade that reached TP1 scores both halves: ½·rr1 + ½·(what the runner made). With
 *   targets at 2R and 3R that is +1R if the runner comes back to entry and +2.5R at TP2.
 * - If SL and a TP are both touched inside one bar, assume SL first (worst case).
 * - Day trades (`valid_until` set) are closed at that time at the bar close; other signals
 *   expire after `expiryBars` bars, marked to the last close (a runner's half included).
 * Result R = reward / initial risk.
 */

/** Share of the position closed at TP1. */
export const TP1_SHARE = 0.5;

export interface PriceRange {
  high: number;
  low: number;
  close: number;
  time: number; // unix sec: tick time, or the bar's CLOSE time
  isBarClose: boolean;
  /** Bar open time, when known. A bar that starts after `valid_until` gets no fills. */
  start?: number;
}

/** True when the candle opening at `barTime` came after the signal's own trigger candle, whatever timeframe either is on. */
export const afterTrigger = (sig: Signal, barTime: number): boolean => barTime >= sig.bar_time + TF_SECONDS[sig.timeframe];

/**
 * How many of the signal's OWN candles this closed bar completes, so a trade keeps its time limit
 * when the chart timeframe changes: four 1h bars count as one candle of a 4h signal.
 */
function barsCounted(sig: Signal, r: PriceRange): number {
  if (r.start === undefined) return 1;
  const tfSec = TF_SECONDS[sig.timeframe];
  return Math.floor((r.time - sig.bar_time) / tfSec) - Math.floor((r.start - sig.bar_time) / tfSec);
}

export function updateSignal(sig: Signal, r: PriceRange, expiryBars: number): Signal | null {
  if (!sig.active) return null;
  // Filled or cancelled by 15-minute candles only (lib/engine/confirm.ts).
  if (sig.status === "pending" && sig.confirm_tf) return null;
  const buy = sig.direction === "BUY";
  const risk = Math.abs(sig.entry - sig.stop_loss);
  const rAt = (price: number) => ((buy ? price - sig.entry : sig.entry - price) / risk);
  const at = new Date(r.time * 1000).toISOString();
  /** Result of a trade that banked its first part at TP1 and closed the rest at `price`. */
  const splitR = (price: number) => round2(TP1_SHARE * rAt(sig.take_profit_1) + (1 - TP1_SHARE) * rAt(price));
  const s: Signal = { ...sig, scoring: "half" };
  const reachedUp = (lvl: number) => (buy ? r.high >= lvl : r.low <= lvl);
  const reachedDown = (lvl: number) => (buy ? r.low <= lvl : r.high >= lvl);
  const until = s.valid_until ? Date.parse(s.valid_until) / 1000 : null;
  const pastUntil = until !== null && r.time >= until;
  const closeAtUntil = s.close_at_valid_until !== false;

  if (s.status === "pending") {
    // Tracking resumed after the deadline (e.g. downtime): no fills on a later bar.
    if (until !== null && r.start !== undefined && r.start >= until) return cancel(s, at);
    const filled = buy ? r.low <= s.entry : r.high >= s.entry;
    if (!filled) {
      if (reachedUp(s.take_profit_1) || pastUntil) return cancel(s, at);
      return null;
    }
    s.status = "open";
    s.filled_at = at;
    if (reachedDown(s.stop_loss)) return close(s, "sl", -1, at);
    if (closeAtUntil && pastUntil) return close(s, "expired", round2(rAt(r.close)), at);
    if (r.isBarClose) s.bars_open += barsCounted(s, r);
    return s;
  }

  if (s.status === "open") {
    if (reachedDown(s.stop_loss)) return close(s, "sl", -1, at);
    if (reachedUp(s.take_profit_2)) return close(s, "tp2", splitR(s.take_profit_2), at);
    if (reachedUp(s.take_profit_1)) {
      s.status = "tp1";
      s.result_r = splitR(s.entry); // banked so far
    }
  } else if (s.status === "tp1") {
    if (reachedDown(s.entry)) return close(s, "tp1", splitR(s.entry), at);
    if (reachedUp(s.take_profit_2)) return close(s, "tp2", splitR(s.take_profit_2), at);
  }

  if (until !== null && closeAtUntil) {
    // Day trade: flat by the deadline.
    if (pastUntil) {
      if (s.status === "open") return close(s, "expired", round2(rAt(r.close)), at);
      if (s.status === "tp1") return close(s, "tp1", splitR(r.close), at);
    }
    if (r.isBarClose) s.bars_open += barsCounted(s, r);
  } else if (r.isBarClose) {
    s.bars_open += barsCounted(s, r);
    if (s.bars_open >= expiryBars) {
      if (s.status === "open") return close(s, "expired", round2(rAt(r.close)), at);
      if (s.status === "tp1") return close(s, "tp1", splitR(r.close), at);
    }
  }
  const changed = s.status !== sig.status || s.bars_open !== sig.bars_open;
  return changed ? s : null;
}

export function cancel(s: Signal, at: string): Signal {
  return { ...s, status: "cancelled", active: false, result_r: null, closed_at: at };
}
function close(s: Signal, status: Signal["status"], r: number, at: string): Signal {
  return { ...s, status, active: false, result_r: r, closed_at: at };
}
const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Signals stored before half was closed at TP1 counted the full target on the whole position
 * (+2R and +3R). Restate those on the current rule when they are read, so old and new results
 * can be averaged. A TP1 result is restated with its runner closed at entry, because the price
 * of a runner that expired was not kept.
 */
export function restateResult(s: Signal): Signal {
  if (s.scoring === "half" || s.result_r === null || (s.status !== "tp1" && s.status !== "tp2")) return s;
  const risk = Math.abs(s.entry - s.stop_loss);
  if (!(risk > 0)) return s;
  const r1 = Math.abs(s.take_profit_1 - s.entry) / risk;
  const r2 = Math.abs(s.take_profit_2 - s.entry) / risk;
  const runner = s.status === "tp2" ? r2 : 0;
  return { ...s, scoring: "half", result_r: round2(TP1_SHARE * r1 + (1 - TP1_SHARE) * runner) };
}

export interface Stats {
  /** Trades: every signal except cancelled limit orders. */
  total: number;
  closed: number;
  wins: number;
  losses: number;
  winRate: number | null;
  avgR: number | null;
  totalR: number;
  /** Active: filled trades plus pending orders. */
  open: number;
  pending: number;
  cancelled: number;
}

export function computeStats(all: Signal[]): Stats {
  const signals = all.filter((s) => s.status !== "cancelled");
  const closed = signals.filter((s) => !s.active);
  const wins = closed.filter((s) => s.status === "tp1" || s.status === "tp2").length;
  const losses = closed.filter((s) => s.status === "sl").length;
  const totalR = closed.reduce((a, s) => a + (s.result_r ?? 0), 0);
  return {
    total: signals.length,
    closed: closed.length,
    wins,
    losses,
    winRate: closed.length ? wins / closed.length : null,
    avgR: closed.length ? Math.round((totalR / closed.length) * 100) / 100 : null,
    totalR: Math.round(totalR * 100) / 100,
    open: signals.filter((s) => s.active).length,
    pending: signals.filter((s) => s.status === "pending").length,
    cancelled: all.length - signals.length,
  };
}
