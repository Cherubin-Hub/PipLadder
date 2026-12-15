import "server-only";
import { randomUUID } from "node:crypto";
import { templateReason } from "../ai/explain";
import type { EvalResult } from "../engine/evaluate";
import { ema } from "../engine/indicators";
import type { FeedKind, Settings, Signal } from "../engine/schema";
import { TF_SECONDS, type Candle } from "../engine/types";

export interface Overlays {
  fast: { time: number; value: number }[];
  slow: { time: number; value: number }[];
}

/** A new open signal from an evaluation on the closed `bar`. Shared by the live engine and the hourly scan. */
export function buildSignal(pair: string, bar: Candle, res: Extract<EvalResult, { kind: "signal" }>, settings: Settings, feed: FeedKind): Signal {
  const tfSec = TF_SECONDS[settings.timeframe];
  const base: Signal = {
    id: randomUUID(),
    pair,
    timeframe: settings.timeframe,
    strategy: settings.strategy,
    setup: res.raw.setup,
    ...res.levels,
    confidence_score: res.confidence,
    confidence_reason: "",
    reason_source: "template",
    indicators: Object.fromEntries(Object.entries(res.raw.indicators).filter(([, v]) => Number.isFinite(v))),
    created_at: new Date((bar.time + tfSec) * 1000).toISOString(),
    bar_time: bar.time,
    status: "open",
    active: true,
    closed_at: null,
    result_r: null,
    bars_open: 0,
    feed,
    order: "market",
    valid_until: null,
    filled_at: null,
    setup_key: null,
  };
  base.confidence_reason = templateReason(base, res.raw.notes);
  return base;
}

/** EMA lines drawn on the chart (the EMA + RSI strategy's periods). */
export function computeOverlays(list: Candle[], settings: Settings, tail?: number): Overlays {
  const p = settings.params["ema-rsi"];
  const closes = list.map((c) => c.close);
  const map = (arr: number[]) => arr.map((v, i) => ({ time: list[i].time, value: v })).filter((x) => Number.isFinite(x.value));
  const fast = map(ema(closes, p.fast));
  const slow = map(ema(closes, p.slow));
  return tail ? { fast: fast.slice(-tail), slow: slow.slice(-tail) } : { fast, slow };
}
