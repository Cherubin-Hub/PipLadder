/** A single OHLC bar. `time` is the bar's OPEN time in unix seconds (UTC). */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export const TIMEFRAMES = ["1min", "5min", "15min", "30min", "1h", "4h", "1day"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TF_SECONDS: Record<Timeframe, number> = {
  "1min": 60,
  "5min": 300,
  "15min": 900,
  "30min": 1800,
  "1h": 3600,
  "4h": 14400,
  "1day": 86400,
};

export type Direction = "BUY" | "SELL";

/** What a strategy returns before the shared risk layer turns it into a full signal. */
export interface RawSignal {
  direction: Direction;
  /** Entry price (market at close, or the limit level that the bar traded through). */
  entry: number;
  /** Structure level the stop sits beyond, BEFORE the ATR buffer is applied. */
  structureLevel: number;
  /** 0..1 confluence score computed by the strategy (code only, never the LLM). */
  confluence: number;
  /** Short machine-written facts, used for the template reason and as LLM context. */
  notes: string[];
  /** Indicator snapshot for display / explanation. */
  indicators: Record<string, number>;
  /** Strategy-specific setup label, e.g. "ema-cross", "breakout-retest", "ob". */
  setup: string;
  /** market (default) = enter at bar close; limit = pending pullback order at `entry`. */
  order?: "market" | "limit";
  /** For limit orders: cancel the unfilled pending order after this many bars. */
  validUntilBars?: number;
  /** For limit orders: wait for a rejection candle on this timeframe at `entry` instead of filling on touch. */
  confirm?: "15min";
}
