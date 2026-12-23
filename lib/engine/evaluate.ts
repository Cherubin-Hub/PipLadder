import { atr } from "./indicators";
import { pausedBy, type NewsEvent } from "./news";
import { applyRisk, type Levels } from "./risk";
import type { Settings } from "./schema";
import { STRATEGIES } from "./strategies";
import { TF_SECONDS, type Candle, type RawSignal, type Timeframe } from "./types";

export type EvalResult =
  | { kind: "signal"; raw: RawSignal; levels: Levels; confidence: number }
  | { kind: "none"; reason: string };

/**
 * Pure: run the active strategy + risk layer on CLOSED candles.
 * Same code path for live engine, replay and backtest.
 * `news`: scheduled events, used only when the news pause is on in the settings.
 */
export function evaluate(pair: string, candles: Candle[], settings: Settings, tf: Timeframe = settings.timeframe, news: NewsEvent[] = []): EvalResult {
  const strat = STRATEGIES[settings.strategy];
  const params = strat.params.parse(settings.params[settings.strategy] ?? {});
  const need = Math.max(strat.warmup(params), settings.risk.atrPeriod + 1);
  if (candles.length <= need) return { kind: "none", reason: `warming up (${candles.length}/${need + 1} bars)` };

  const atrSeries = atr(candles, settings.risk.atrPeriod);
  const raw = strat.evaluate(candles, { pair, atr: atrSeries, timeframe: tf }, params);
  if (!raw) return { kind: "none", reason: "no setup" };

  const bar = candles[candles.length - 1];
  const closeTime = bar.time + TF_SECONDS[tf];
  const res = applyRisk(raw, {
    pair,
    candles,
    atr: atrSeries[atrSeries.length - 1],
    closeTime,
    risk: settings.risk,
    sessions: settings.sessions,
    blockWeekend: settings.blockWeekend,
    news: pausedBy(pair, closeTime, news, settings.news),
  });
  if (!res.ok) return { kind: "none", reason: `rejected: ${res.reason}` };

  // Confidence: strategy confluence, nudged by session quality. Code only.
  const sessionBonus = res.levels.session === "london-ny-overlap" ? 0.05 : 0;
  const confidence = Math.round(Math.min(1, raw.confluence + sessionBonus) * 100) / 100;
  return { kind: "signal", raw, levels: res.levels, confidence };
}
