import type { Signal } from "./schema";

/**
 * Outcome rules (kept deliberately simple and conservative):
 * - pending (limit order): fills when price touches entry. If price reaches TP1 first, or
 *   the order outlives `valid_until`, it is cancelled (not a trade). A bar that fills the
 *   order AND touches the stop counts as a loss; a target on the fill bar is not counted.
 * - open: SL hit → "sl" (−1R). TP2 hit → "tp2". TP1 hit → "tp1", stays active as a runner
 *   with the stop moved to entry (breakeven).
 * - tp1 runner: back to entry → closed as "tp1" (+rr1 R). TP2 hit → "tp2" (+rr2 R).
 * - If SL and a TP are both touched inside one bar, assume SL first (worst case).
 * - Day trades (`valid_until` set) are closed at that time at the bar close; other signals
 *   expire after `expiryBars` bars, marked to the last close.
 * Result R = reward / initial risk, where reward is measured to the level that closed it.
 */
export interface PriceRange {
  high: number;
  low: number;
  close: number;
  time: number; // unix sec: tick time, or the bar's CLOSE time
  isBarClose: boolean;
  /** Bar open time, when known. A bar that starts after `valid_until` gets no fills. */
  start?: number;
}

export function updateSignal(sig: Signal, r: PriceRange, expiryBars: number): Signal | null {
  if (!sig.active) return null;
  const buy = sig.direction === "BUY";
  const risk = Math.abs(sig.entry - sig.stop_loss);
  const rAt = (price: number) => ((buy ? price - sig.entry : sig.entry - price) / risk);
  const at = new Date(r.time * 1000).toISOString();
  const s: Signal = { ...sig };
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
    if (r.isBarClose) s.bars_open += 1;
    return s;
  }

  if (s.status === "open") {
    if (reachedDown(s.stop_loss)) return close(s, "sl", -1, at);
    if (reachedUp(s.take_profit_2)) return close(s, "tp2", round2(rAt(s.take_profit_2)), at);
    if (reachedUp(s.take_profit_1)) {
      s.status = "tp1";
      s.result_r = round2(rAt(s.take_profit_1));
    }
  } else if (s.status === "tp1") {
    if (reachedDown(s.entry)) return close(s, "tp1", round2(rAt(s.take_profit_1)), at);
    if (reachedUp(s.take_profit_2)) return close(s, "tp2", round2(rAt(s.take_profit_2)), at);
  }

  if (until !== null && closeAtUntil) {
    // Day trade: flat by the deadline.
    if (pastUntil) {
      if (s.status === "open") return close(s, "expired", round2(rAt(r.close)), at);
      if (s.status === "tp1") return close(s, "tp1", round2(rAt(s.take_profit_1)), at);
    }
    if (r.isBarClose) s.bars_open += 1;
  } else if (r.isBarClose) {
    s.bars_open += 1;
    if (s.bars_open >= expiryBars) {
      if (s.status === "open") return close(s, "expired", round2(rAt(r.close)), at);
      if (s.status === "tp1") return close(s, "tp1", round2(rAt(s.take_profit_1)), at);
    }
  }
  const changed = s.status !== sig.status || s.bars_open !== sig.bars_open;
  return changed ? s : null;
}

function cancel(s: Signal, at: string): Signal {
  return { ...s, status: "cancelled", active: false, result_r: null, closed_at: at };
}
function close(s: Signal, status: Signal["status"], r: number, at: string): Signal {
  return { ...s, status, active: false, result_r: r, closed_at: at };
}
const round2 = (x: number) => Math.round(x * 100) / 100;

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
