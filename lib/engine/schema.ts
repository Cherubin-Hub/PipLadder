import { z } from "zod";
import { TIMEFRAMES } from "./types";

export const STRATEGY_IDS = ["liquidity-sweep"] as const;
export type StrategyId = (typeof STRATEGY_IDS)[number];
/** Removed strategies, kept so signals they stored still load in History. */
const PAST_STRATEGY_IDS = ["ema-rsi", "sr", "smc"] as const;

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
  strategy: z.enum([...STRATEGY_IDS, ...PAST_STRATEGY_IDS]),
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
  /** Identifies the setup a limit order came from. */
  setup_key: z.string().nullable().default(null),
});
export type Signal = z.infer<typeof SignalSchema>;

// ---------- Strategy params ----------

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

/** Optional pause of new signals around scheduled high-impact news (lib/engine/news.ts). Not part of a setup. */
export const NewsSettings = z.object({
  /** Off by default, so settings saved before this existed keep their rules. */
  pause: z.boolean().default(false),
  /** Minutes. Up to a day before, so 4h and daily charts can use it too. */
  before: z.number().int().min(0).max(1440).default(30),
  after: z.number().int().min(0).max(1440).default(60),
});
export type NewsSettings = z.infer<typeof NewsSettings>;

export const SettingsSchema = z.object({
  /** Settings saved with a strategy that has been removed fall back to this one. */
  strategy: z.enum(STRATEGY_IDS).default("liquidity-sweep").catch("liquidity-sweep"),
  params: z
    .object({
      "liquidity-sweep": LiquiditySweepParams.default(LiquiditySweepParams.parse({})),
    })
    .default({
      "liquidity-sweep": LiquiditySweepParams.parse({}),
    }),
  risk: RiskSettings.default(RiskSettings.parse({})),
  sessions: z.array(z.enum(SESSIONS)).default(["london", "newyork"]),
  blockWeekend: z.boolean().default(true),
  news: NewsSettings.default(NewsSettings.parse({})),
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
