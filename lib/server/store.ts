import type { Settings, Signal } from "../engine/schema";
import type { Candle } from "../engine/types";

export interface SignalQuery {
  limit?: number;
  pair?: string;
  strategy?: string;
  status?: string;
  feed?: string;
  activeOnly?: boolean;
}

/** Everything the app persists. Two backends: Supabase Postgres (hosted) and sql.js (local). */
export interface Store {
  kind: "postgres" | "sqlite";
  getSettings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;
  upsertSignal(s: Signal): Promise<void>;
  listSignals(q?: SignalQuery): Promise<Signal[]>;
  clearSignals(): Promise<void>;
  saveCandles(pair: string, timeframe: string, candles: Candle[]): Promise<void>;
  /** The most recent `limit` candles, oldest first. */
  getCandles(pair: string, timeframe: string, limit: number): Promise<Candle[]>;
  getState<T>(key: string): Promise<T | null>;
  setState(key: string, value: unknown): Promise<void>;
  /** Take a named lock for `seconds` unless someone else holds an unexpired one. */
  acquireLease(name: string, seconds: number): Promise<boolean>;
  releaseLease(name: string): Promise<void>;
  /** Persist pending writes immediately (no-op for Postgres). */
  flush(): Promise<void>;
}
