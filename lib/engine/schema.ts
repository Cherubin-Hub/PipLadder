import { z } from "zod";
import { TIMEFRAMES } from "./types";

export const STRATEGY_IDS = ["ema-rsi", "sr", "smc", "liquidity-sweep"] as const;
export type StrategyId = (typeof STRATEGY_IDS)[number];

/**
 * pending = limit order waiting to fill; cancelled = never filled (price ran to TP1 first,
 * or the day ended). Cancelled signals are not trades and don't count in results.
 */
export const SIGNAL_STATUSES = ["pending", "open", "tp1", "tp2", "sl", "expired", "cancelled"] as const;
export type SignalStatus = (typeof SIGNAL_STATUSES)[number];

export const SESSIONS = ["asia", "london", "newyork", "overlap"] as const;
export type SessionName = (typeof SESSIONS)[number];

/** Which price feed produced a signal. Demo signals come from simulated prices. */
export const FEEDS = ["demo", "twelvedata"] as const;
export type FeedKind = (typeof FEEDS)[number];

/** The one signal contract used by engine, DB, API, UI and the forex-analyst skill. */
export const SignalSchema = z.object({
  id: z.string(),
  pair: z.string(),
  timeframe: z.enum(TIMEFRAMES),
  strategy: z.enum(STRATEGY_IDS),
  setup: z.string(),
  direction: z.enum(["BUY", "SELL"]),
  entry: z.number().finite(),
  stop_loss: z.number().finite(),
  take_profit_1: z.number().finite(),
  take_profit_2: z.number().finite(),
  rr_ratio: z.number().finite().positive(),
  atr: z.number().finite().positive(),
  session: z.string(),
  confidence_score: z.number().min(0).max(1),
  confidence_reason: z.string(),
  reason_source: z.enum(["claude", "gemini", "template"]),
  indicators: z.record(z.string(), z.number()),
  created_at: z.string(), // ISO, = close time of the trigger bar
  bar_time: z.number(), // unix sec of the trigger bar's open
  status: z.enum(SIGNAL_STATUSES),
  /** Active = still being tracked (open, or tp1 running toward tp2). */
  active: z.boolean(),
  closed_at: z.string().nullable(),
  result_r: z.number().nullable(),
  /** "half" = result_r closes half at TP1. Missing on signals stored before that rule (see restateResult). */
  scoring: z.literal("half").optional(),
  bars_open: z.number().int(),
  /** Set when a pending signal waits for a rejection candle on this timeframe (lib/engine/confirm.ts). */
  confirm_tf: z.literal("15min").nullable().optional(),
  /** Confirmed signals: unix sec up to which 15-minute candles have been processed. */
  ltf_until: z.number().nullable().optional(),
  /** Signals stored before this field existed all came from the demo feed. */
  feed: z.enum(FEEDS).default("demo"),
  /** market = enter at the signal bar's close; limit = pending order at `entry`. */
  order: z.enum(["market", "limit"]).default("market"),
  /** ISO time a limit order expires if unfilled, and (when close_at_valid_until is true) when a filled one closes. */
  valid_until: z.string().nullable().default(null),
  /** True for day-trade limits (flatten filled trade at valid_until); false for pullback limits (valid_until only cancels unfilled orders). */
  close_at_valid_until: z.boolean().default(true),
  filled_at: z.string().nullable().default(null),
  /** Identifies the zone a day-plan setup came from, so one zone is used once. */
  setup_key: z.string().nullable().default(null),
});
export type Signal = z.infer<typeof SignalSchema>;

// ---------- Strategy params ----------

export const EmaRsiParams = z.object({
  fast: z.number().int().min(2).max(200).default(20),
  slow: z.number().int().min(3).max(400).default(50),
  rsiPeriod: z.number().int().min(2).max(50).default(14),
  rsiMid: z.number().min(30).max(70).default(50),
  lookback: z.number().int().min(3).max(50).default(10),
});
export const SrParams = z.object({
  swingStrength: z.number().int().min(2).max(10).default(3),
  zoneLookback: z.number().int().min(30).max(400).default(120),
  mergeAtr: z.number().min(0.05).max(1).default(0.25),
  retestWindow: z.number().int().min(3).max(60).default(20),
  minWickPct: z.number().min(0.3).max(0.9).default(0.5),
});
export const SmcParams = z.object({
  swingStrength: z.number().int().min(2).max(10).default(3),
  bosWindow: z.number().int().min(5).max(100).default(30),
  obSearch: z.number().int().min(3).max(30).default(10),
  preferFvg: z.boolean().default(true),
});
export const LiquiditySweepParams = z.object({
  usePd: z.boolean().default(true),
  usePw: z.boolean().default(true),
  useAsia: z.boolean().default(true),
  useEq: z.boolean().default(true),
  useSwing: z.boolean().default(true),
  reclaimBars: z.number().int().min(1).max(3).default(2),
  maxBreachAtr: z.number().min(0.1).max(5).default(1.0),
  swingStrength: z.number().int().min(2).max(10).default(3),
  swingLookback: z.number().int().min(20).max(200).default(120),
  eqTolAtr: z.number().min(0.05).max(1).default(0.2),
  useTrendFilter: z.boolean().default(false),
  biasFast: z.number().int().min(5).max(50).default(20),
  biasSlow: z.number().int().min(10).max(60).default(50),
  useFibLimit: z.boolean().default(true),
  limitExpiryBars: z.number().int().min(1).max(48).default(6),
  /** Off by default so settings saved before this existed keep their rules; the 1h setup turns it on. */
  useStructureBreak: z.boolean().default(false),
  breakBars: z.number().int().min(1).max(48).default(12),
  breakSwing: z.number().int().min(1).max(5).default(2),
  minDisplacementAtr: z.number().min(0).max(5).default(1),
  /** Off by default for the same reason; the 1h setup turns both on. */
  useSessions: z.boolean().default(false),
  useConfirm15m: z.boolean().default(false),
});

export type EmaRsiParams = z.infer<typeof EmaRsiParams>;
export type SrParams = z.infer<typeof SrParams>;
export type SmcParams = z.infer<typeof SmcParams>;
export type LiquiditySweepParams = z.infer<typeof LiquiditySweepParams>;

// ---------- Settings ----------

export const RiskSettings = z.object({
  atrPeriod: z.number().int().min(5).max(50).default(14),
  atrBuffer: z.number().min(0).max(5).default(1.5),
  rr1: z.number().min(0.5).max(10).default(2),
  rr2: z.number().min(0.5).max(20).default(3),
  minRR: z.number().min(0.5).max(10).default(2),
  maxSpreadPctOfRisk: z.number().min(1).max(100).default(10),
  expiryBars: z.number().int().min(4).max(500).default(48),
});
export type RiskSettings = z.infer<typeof RiskSettings>;

/**
 * Day plan: 1h Smart Money setups posted in advance as limit orders, with a 4h trend filter.
 * Backtested (scripts/backtest-real.ts) and weaker than confirmed entries, so the engine does
 * not use it; the dashboard shows watch zones instead (lib/engine/watchzones.ts).
 */
export const DayPlanSettings = z.object({
  useBias: z.boolean().default(true),
  biasFast: z.number().int().min(5).max(100).default(20),
  biasSlow: z.number().int().min(10).max(200).default(50),
  /** No new setups in the last N hours before the New York close. */
  lastEntryHours: z.number().min(0).max(12).default(4),
  /** Skip zones whose entry is further than this many ATRs from the current price. */
  maxDistanceAtr: z.number().min(0.5).max(10).default(3),
});
export type DayPlanSettings = z.infer<typeof DayPlanSettings>;
export const DAYPLAN_TIMEFRAME = "1h" as const;

export const SettingsSchema = z.object({
  dayplan: DayPlanSettings.default(DayPlanSettings.parse({})),
  /** The Classic setup. Over six years of real 1h data it lost slightly after spread. */
  strategy: z.enum(STRATEGY_IDS).default("smc"),
  params: z
    .object({
      "ema-rsi": EmaRsiParams.default(EmaRsiParams.parse({})),
      sr: SrParams.default(SrParams.parse({})),
      smc: SmcParams.default(SmcParams.parse({})),
      "liquidity-sweep": LiquiditySweepParams.default(LiquiditySweepParams.parse({})),
    })
    .default({
      "ema-rsi": EmaRsiParams.parse({}),
      sr: SrParams.parse({}),
      smc: SmcParams.parse({}),
      "liquidity-sweep": LiquiditySweepParams.parse({}),
    }),
  risk: RiskSettings.default(RiskSettings.parse({})),
  sessions: z.array(z.enum(SESSIONS)).default(["london", "newyork"]),
  blockWeekend: z.boolean().default(true),
  pairs: z.array(z.string()).min(1).max(8).default(["EUR/USD", "GBP/USD", "USD/JPY", "XAU/USD"]),
  timeframe: z.enum(TIMEFRAMES).default("1h"),
  aiNotes: z.boolean().default(true),
  /** Who writes explanations. "auto": Claude if ANTHROPIC_API_KEY is set, else Gemini if GEMINI_API_KEY is set. */
  aiProvider: z.enum(["auto", "claude", "gemini"]).default("auto"),
  dataSource: z.enum(["auto", "demo", "twelvedata"]).default("auto"),
  /** Twelve Data credit budget. Free tier: 8/min, 800/day. */
  creditsPerMinute: z.number().int().min(1).max(5000).default(8),
  creditsPerDay: z.number().int().min(10).max(1_000_000).default(800),
  /** Demo feed: seconds per simulated bar. */
  demoBarSeconds: z.number().int().min(2).max(120).default(6),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});
