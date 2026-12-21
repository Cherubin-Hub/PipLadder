import type { z } from "zod";
import type { Candle, RawSignal, Timeframe } from "../types";
import { EmaRsiParams, LiquiditySweepParams, SmcParams, SrParams, type StrategyId } from "../schema";
import { emaRsi } from "./ema-rsi";
import { supportResistance } from "./sr";
import { smartMoney } from "./smc";
import { liquiditySweep } from "./liquidity-sweep";

export interface EngineCtx {
  pair: string;
  /** ATR series aligned with candles (risk.atrPeriod). */
  atr: number[];
  /** Chart timeframe of `candles`, used by strategies that build day/week/HTF context. */
  timeframe?: Timeframe;
}

export interface ParamField {
  key: string;
  label: string;
  type: "int" | "number" | "boolean";
  min?: number;
  max?: number;
  step?: number;
  help?: string;
  /** Only show this field in Settings when at least one of these boolean params is enabled. */
  visibleWhenAny?: string[];
}

export interface Strategy<P> {
  id: StrategyId;
  name: string;
  summary: string;
  params: z.ZodType<P>;
  fields: ParamField[];
  /** Bars needed before the strategy can produce anything. */
  warmup(p: P): number;
  /** Evaluate on CLOSED candles only. The last element is the most recent closed bar. */
  evaluate(candles: Candle[], ctx: EngineCtx, p: P): RawSignal | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const STRATEGIES: Record<StrategyId, Strategy<any>> = {
  "ema-rsi": emaRsi,
  sr: supportResistance,
  smc: smartMoney,
  "liquidity-sweep": liquiditySweep,
};

export { EmaRsiParams, SrParams, SmcParams, LiquiditySweepParams };
