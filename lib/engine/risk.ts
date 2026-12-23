import type { NewsEvent } from "./news";
import { instrument, roundPrice } from "./pips";
import type { RiskSettings, SessionName } from "./schema";
import { isWeekend, sessionAllowed, sessionAt } from "./sessions";
import type { Candle, RawSignal } from "./types";

export interface RiskCtx {
  pair: string;
  candles: Candle[]; // closed candles; last = trigger bar
  atr: number; // ATR at the trigger bar
  /** Close time of the trigger bar, unix sec. */
  closeTime: number;
  risk: RiskSettings;
  sessions: SessionName[];
  blockWeekend: boolean;
  /** Set when the news pause covers this bar's close (lib/engine/news.ts). */
  news?: NewsEvent | null;
  /** Spread override in price units; defaults to the instrument's typical spread. */
  spread?: number;
}

export interface Levels {
  direction: RawSignal["direction"];
  entry: number;
  stop_loss: number;
  take_profit_1: number;
  take_profit_2: number;
  rr_ratio: number;
  atr: number;
  session: string;
}

export type RiskResult = { ok: true; levels: Levels } | { ok: false; reason: string };

/** Turn a strategy's raw idea into concrete, validated levels — or reject it with a reason. */
export function applyRisk(raw: RawSignal, ctx: RiskCtx): RiskResult {
  const { risk, pair } = ctx;
  const inst = instrument(pair);
  const bar = ctx.candles[ctx.candles.length - 1];
  const prev = ctx.candles[ctx.candles.length - 2];

  if (!Number.isFinite(ctx.atr) || ctx.atr <= 0) return { ok: false, reason: "atr-unavailable" };

  // ---- Time filters
  if (ctx.blockWeekend && isWeekend(ctx.closeTime)) return { ok: false, reason: "weekend" };
  const sess = sessionAt(ctx.closeTime);
  if (!sessionAllowed(sess, ctx.sessions)) return { ok: false, reason: `off-session (${sess.label})` };
  if (ctx.news) return { ok: false, reason: `news (${ctx.news.currency} ${ctx.news.title})` };
  if (prev && bar.time - prev.time > 2 * 86400 && Math.abs(bar.open - prev.close) > ctx.atr) {
    return { ok: false, reason: "weekend-gap" };
  }

  // ---- Levels
  const buy = raw.direction === "BUY";
  const buffer = risk.atrBuffer * ctx.atr;
  const entry = roundPrice(pair, raw.entry);
  const sl = roundPrice(pair, buy ? raw.structureLevel - buffer : raw.structureLevel + buffer);
  const riskDist = Math.abs(entry - sl);
  if (!Number.isFinite(riskDist) || riskDist <= 0) return { ok: false, reason: "zero-risk" };
  if (buy ? sl >= entry : sl <= entry) return { ok: false, reason: "stop-wrong-side" };
  // A pending limit order must sit on the pullback side of the signal bar's close.
  if (raw.order === "limit" && (buy ? entry >= bar.close : entry <= bar.close)) {
    return { ok: false, reason: "limit-wrong-side" };
  }
  // Trigger bar already traded through the stop → no valid trade.
  if (buy ? bar.low <= sl : bar.high >= sl) return { ok: false, reason: "stopped-intrabar" };

  const tp1 = roundPrice(pair, buy ? entry + risk.rr1 * riskDist : entry - risk.rr1 * riskDist);
  const tp2 = roundPrice(pair, buy ? entry + risk.rr2 * riskDist : entry - risk.rr2 * riskDist);
  const rr = Math.round((Math.abs(tp1 - entry) / riskDist) * 100) / 100;

  if (rr < risk.minRR) return { ok: false, reason: `rr ${rr} < min ${risk.minRR}` };

  const spread = ctx.spread ?? inst.typicalSpreadPips * inst.pipSize;
  if (spread > (risk.maxSpreadPctOfRisk / 100) * riskDist) {
    return { ok: false, reason: "spread-too-wide" };
  }

  const levels: Levels = {
    direction: raw.direction,
    entry,
    stop_loss: sl,
    take_profit_1: tp1,
    take_profit_2: tp2,
    rr_ratio: rr,
    atr: ctx.atr,
    session: sess.label,
  };
  const inv = checkInvariants(levels);
  if (inv) return { ok: false, reason: inv };
  return { ok: true, levels };
}

/** BUY: SL < entry < TP1 ≤ TP2. SELL: TP2 ≤ TP1 < entry < SL. Returns an error string or null. */
export function checkInvariants(l: Pick<Levels, "direction" | "entry" | "stop_loss" | "take_profit_1" | "take_profit_2">): string | null {
  const { entry: e, stop_loss: s, take_profit_1: t1, take_profit_2: t2 } = l;
  const ok =
    l.direction === "BUY" ? s < e && e < t1 && t1 <= t2 : t2 <= t1 && t1 < e && e < s;
  return ok ? null : "invariant-violation";
}
