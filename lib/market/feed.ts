import type { Candle, Timeframe } from "../engine/types";

export interface FeedHandlers {
  tick(pair: string, price: number, time: number): void;
  barClosed(pair: string, bar: Candle): void;
  status(level: "ok" | "warn" | "error", message: string): void;
}

export interface Feed {
  readonly kind: "demo" | "twelvedata";
  /** Closed bars (ascending) plus the currently forming bar, if any. */
  history(pair: string, tf: Timeframe, count: number): Promise<{ closed: Candle[]; forming: Candle | null }>;
  /** Closed 15-minute bars from `since` (unix sec) on, for signals waiting for confirmation. */
  confirmBars(pair: string, since: number): Promise<Candle[]>;
  start(pairs: string[], tf: Timeframe, h: FeedHandlers): void;
  stop(): void;
  /** Current feed clock (unix sec). Demo runs on an accelerated virtual clock. */
  now(): number;
}
