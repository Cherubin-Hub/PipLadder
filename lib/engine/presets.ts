import { DEFAULT_SETTINGS, type RiskSettings, type SessionName, type Settings, type StrategyId } from "./schema";
import type { Timeframe } from "./types";

/**
 * Recommended setups shown on the Setups page, where choosing one saves it straight away. Each
 * one sets the strategy (with its default parameters plus any listed changes), timeframe,
 * sessions, weekend rule and risk rules. Pairs, price data, credits and AI settings are left
 * alone. The shapes follow common practice in trading guides (stop beyond the structure with an
 * ATR buffer, targets at fixed multiples of the risk, London/New York hours for intraday, 4-hour
 * candles for swing trades). The numbers come from `npm run backtest:settings -- --preset=<id>`
 * on real Twelve Data history and should be re-run and updated together with any change here.
 */

export interface PresetBacktest {
  /** Months covered, as shown to the user. */
  period: string;
  trades: number;
  /** Share of trades that ended in profit, 0..1. */
  winRate: number;
  /** Average result per trade in R, after an estimated spread. */
  avgR: number;
  /** Deepest fall from a peak, in R. */
  maxDrawdownR: number;
  /** Average R per trade in the first and second half of the period. */
  halves: [number, number];
}

export type PresetStyle = "intraday" | "swing" | "position";

export const STYLE_NAME: Record<PresetStyle, string> = {
  intraday: "Intraday",
  swing: "Swing",
  position: "Position",
};

export interface Preset {
  id: string;
  name: string;
  /** How long trades usually last: hours (intraday), days (swing) or weeks (position). */
  style: PresetStyle;
  /** One line: what the setup is. */
  summary: string;
  /** Why it is shaped this way and what it gives up. */
  why: string;
  bestFor: string;
  strategy: StrategyId;
  timeframe: Timeframe;
  sessions: SessionName[];
  /** Defaults to true: no signals from Friday 21:00 to Sunday 21:00 UTC. */
  blockWeekend?: boolean;
  /** Changes from the strategy's default parameters, if any. */
  params?: Record<string, number | boolean>;
  risk: RiskSettings;
  backtest: PresetBacktest;
  /** When true, the card stays visible on /setups as disabled with a "COMING SOON" label. */
  comingSoon?: boolean;
}

const CLOSE_TO_STRUCTURE: RiskSettings = { atrPeriod: 14, atrBuffer: 1, rr1: 1.5, rr2: 2.5, minRR: 1.5, maxSpreadPctOfRisk: 10, expiryBars: 48 };
const CLASSIC: RiskSettings = { atrPeriod: 14, atrBuffer: 1.5, rr1: 2, rr2: 3, minRR: 2, maxSpreadPctOfRisk: 10, expiryBars: 48 };
const ALL_SESSIONS: SessionName[] = ["asia", "london", "newyork", "overlap"];

export const PRESETS: Preset[] = [
  {
    id: "intraday-sweep",
    style: "intraday",
    name: "1h Liquidity sweep (50% Fib)",
    summary: "All 5 liquidity pools on 1-hour candles with a 50% Fib limit entry, tight wick stop, and 1:2 / 1:3 targets.",
    why:
      "After a sweep candle closes back inside a pool (within 2 bars), posts a pending limit at the last closed candle's 50% midpoint with the stop 0.1×ATR past the full sweep wick, TP1 at 2R (moves stop to entry), and TP2 at 3R. Unfilled orders cancel after 6 bars or if TP1 hits first. All four pairs were positive (EUR/USD +0.22R, GBP/USD +0.01R, USD/JPY +0.15R, XAU/USD +0.03R). Tradeoff: compared to entering at the close, the 50% limit misses the strongest reversals that don't pull back, and tight stops trigger more 10% spread-guard rejections.",
    bestFor: "Trading 1-hour pullbacks during London and New York hours with fixed 1:2 / 1:3 targets.",
    strategy: "liquidity-sweep",
    timeframe: "1h",
    sessions: ["london", "newyork"],
    params: {
      usePd: true,
      usePw: true,
      useAsia: true,
      useEq: true,
      useSwing: true,
      reclaimBars: 2,
      maxBreachAtr: 1.0,
      useTrendFilter: false,
      useFibLimit: true,
      limitExpiryBars: 6,
    },
    risk: { atrPeriod: 14, atrBuffer: 0.1, rr1: 2, rr2: 3, minRR: 2, maxSpreadPctOfRisk: 10, expiryBars: 48 },
    backtest: { period: "Oct 2025 to Dec 2026", trades: 584, winRate: 0.33, avgR: 0.09, maxDrawdownR: 17.8, halves: [0.11, 0.06] },
  },
  {
    id: "daily-sweep",
    style: "swing",
    name: "Daily high/low sweep",
    summary: "Previous day high/low sweeps on 4-hour candles, aligned with the daily trend.",
    why:
      "Waits for a 4-hour candle to poke past yesterday's high or low and close back inside, trading only in the direction of the daily EMA 20/50 trend. All sessions stay on because 4-hour candles close around the clock, and every parameter can be tuned in Settings. Tested over 31 months — a trend-friendly window — with all four pairs positive (EUR/USD +0.18R, GBP/USD +0.34R, USD/JPY +0.29R, XAU/USD +0.47R); expect flat stretches and deeper drops when daily trends turn choppy.",
    bestFor: "Checking a few times a day with clear prior-day levels and a daily-trend filter.",
    strategy: "liquidity-sweep",
    timeframe: "4h",
    sessions: ALL_SESSIONS,
    params: {
      usePd: true,
      usePw: false,
      useAsia: false,
      useEq: false,
      useSwing: false,
      reclaimBars: 1,
      maxBreachAtr: 1.0,
      useTrendFilter: true,
      useFibLimit: false,
    },
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "May 2024 to Dec 2026", trades: 347, winRate: 0.44, avgR: 0.32, maxDrawdownR: 11, halves: [0.29, 0.35] },
  },
  {
    id: "balanced",
    style: "intraday",
    name: "Balanced intraday",
    summary: "Smart Money on 1-hour candles with a tighter stop and nearer targets.",
    why:
      "The stop sits 1 ATR past the order block or gap instead of 1.5, and the targets are 1.5× and 2.5× the risk. More trades reach TP1 and losing runs are shorter; each win is smaller than in the classic setup.",
    bestFor: "Checking signals during the London and New York sessions.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["london", "newyork"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Oct 2025 to Dec 2026", trades: 709, winRate: 0.44, avgR: 0.24, maxDrawdownR: 11.3, halves: [0.26, 0.22] },
    comingSoon: true,
  },
  {
    id: "classic",
    style: "intraday",
    name: "Classic Smart Money",
    summary: "The app's default: the textbook Smart Money rules on 1-hour candles.",
    why:
      "As most Smart Money guides teach: a stop 1.5 ATR past the zone so normal noise does not hit it, and targets at 2× and 3× the risk. Fewer wins than Balanced, but each one pays more.",
    bestFor: "Following the common 1:2 or better rule, with room for price to breathe.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["london", "newyork"],
    risk: CLASSIC,
    backtest: { period: "Oct 2025 to Dec 2026", trades: 641, winRate: 0.4, avgR: 0.16, maxDrawdownR: 17.8, halves: [0.15, 0.16] },
    comingSoon: true,
  },
  {
    id: "peak-hours",
    style: "intraday",
    name: "Peak hours only",
    summary: "Balanced intraday, limited to the London and New York overlap.",
    why:
      "Signals only while London and New York are both open, about 3 hours a day, when the market is busiest and spreads are tightest. About a third as many signals as Balanced, at a similar average per trade.",
    bestFor: "Fewer signals, all in the same few hours of the day.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["overlap"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Oct 2025 to Dec 2026", trades: 226, winRate: 0.44, avgR: 0.24, maxDrawdownR: 15.1, halves: [0.2, 0.29] },
    comingSoon: true,
  },
  {
    id: "around-the-clock",
    style: "intraday",
    name: "Around the clock",
    summary: "Balanced intraday with the Asia session added.",
    why:
      "Same stop and targets as Balanced, but signals also come during Asian hours, when gold and the yen are active. About a quarter more signals than Balanced; in the test the Asia hours alone were positive but less steady than London and New York.",
    bestFor: "Getting signals at any time of day, not only in the European and American afternoon.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["asia", "london", "newyork"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Oct 2025 to Dec 2026", trades: 877, winRate: 0.44, avgR: 0.27, maxDrawdownR: 14.8, halves: [0.29, 0.24] },
    comingSoon: true,
  },
  {
    id: "london-only",
    style: "intraday",
    name: "London session",
    summary: "Balanced intraday, limited to London hours.",
    why:
      "London is the busiest session of the day, and many breaks of structure start at its open. Fewer signals than Balanced at a similar average per trade, but signals bunch together, so losing runs went deeper in the test.",
    bestFor: "Trading the European morning and afternoon only.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["london"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Oct 2025 to Dec 2026", trades: 511, winRate: 0.44, avgR: 0.27, maxDrawdownR: 20.7, halves: [0.3, 0.23] },
    comingSoon: true,
  },
  {
    id: "runner",
    style: "intraday",
    name: "Let it run",
    summary: "Classic Smart Money with a far second target and more time to reach it.",
    why:
      "Take part of the trade at TP1 (2× the risk), then let the rest run to 4× the risk, the usual partial-profit approach. A trade may stay open up to 72 candles (3 days); with the default 48 the far target is often not reached in time. Fewer trades win, but the winners are bigger.",
    bestFor: "Holding trades overnight and accepting fewer, larger wins.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["london", "newyork"],
    risk: { ...CLASSIC, rr2: 4, expiryBars: 72 },
    backtest: { period: "Oct 2025 to Dec 2026", trades: 603, winRate: 0.38, avgR: 0.21, maxDrawdownR: 17.8, halves: [0.24, 0.18] },
    comingSoon: true,
  },
  {
    id: "swing",
    style: "swing",
    name: "Swing on 4-hour",
    summary: "Support and resistance breakouts and retests on 4-hour candles.",
    why:
      "Break-and-retest is usually traded on 4-hour or daily charts, where levels hold longer. Every session is on because 4-hour candles close around the clock, and a trade may stay open up to 48 candles (8 days). Watch zones on the dashboard are a Smart Money feature, so they stay empty.",
    bestFor: "Checking a few times a day instead of every hour.",
    strategy: "sr",
    timeframe: "4h",
    sessions: ALL_SESSIONS,
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "May 2024 to Dec 2026", trades: 1411, winRate: 0.41, avgR: 0.2, maxDrawdownR: 14.2, halves: [0.18, 0.21] },
    comingSoon: true,
  },
  {
    id: "smart-money-swing",
    style: "swing",
    name: "Smart Money swing",
    summary: "Smart Money order blocks and gaps on 4-hour candles.",
    why:
      "The same rules as the intraday setups, applied to bigger moves: a stop 1 ATR past the zone, TP1 at 1.5× and TP2 at 3× the risk, every session on. In the test EUR/USD did best and gold only broke even, and the second half was weaker than the first.",
    bestFor: "Smart Money traders who check a few times a day and keep trades for days.",
    strategy: "smc",
    timeframe: "4h",
    sessions: ALL_SESSIONS,
    risk: { ...CLOSE_TO_STRUCTURE, rr2: 3 },
    backtest: { period: "May 2024 to Dec 2026", trades: 479, winRate: 0.4, avgR: 0.2, maxDrawdownR: 14.2, halves: [0.27, 0.16] },
    comingSoon: true,
  },
  {
    id: "trend-swing",
    style: "swing",
    name: "Trend swing",
    summary: "EMA 12/26 trend with RSI pullbacks on 4-hour candles.",
    why:
      "Enters in the direction of the 12 and 26 EMA trend (the pair behind MACD) when RSI pulls back to 50, with a stop 1 ATR away and targets at 1.5× and 2.5× the risk. About half the trades won and it had the shallowest losing run of all the setups; USD/JPY only broke even. Trend rules lose in sideways markets.",
    bestFor: "Following clear trends a few times a day.",
    strategy: "ema-rsi",
    timeframe: "4h",
    sessions: ALL_SESSIONS,
    params: { fast: 12, slow: 26 },
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "May 2024 to Dec 2026", trades: 390, winRate: 0.49, avgR: 0.19, maxDrawdownR: 7.3, halves: [0.18, 0.19] },
    comingSoon: true,
  },
  {
    id: "daily-trend",
    style: "position",
    name: "Daily trend",
    summary: "EMA 20/50 trend with RSI pullbacks on daily candles.",
    why:
      "The slowest setup: one candle a day, a trade may stay open up to 48 days, and weekend candles count because the daily candle closes at midnight UTC. Tested over 18 years. It was barely positive from 2009 to 2017 and better since, and EUR/USD only broke even, so expect long flat stretches.",
    bestFor: "Checking once a day and holding for weeks.",
    strategy: "ema-rsi",
    timeframe: "1day",
    sessions: ALL_SESSIONS,
    blockWeekend: false,
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Dec 2008 to Dec 2026", trades: 278, winRate: 0.49, avgR: 0.12, maxDrawdownR: 11.8, halves: [0.04, 0.22] },
    comingSoon: true,
  },
];

export const presetById = (id: string): Preset | undefined => PRESETS.find((p) => p.id === id);

/** The strategy parameters a preset uses: the strategy's defaults plus the preset's changes. */
export function presetParams(p: Preset): Record<string, number | boolean> {
  return { ...(DEFAULT_SETTINGS.params[p.strategy] as Record<string, number | boolean>), ...p.params };
}

/** The settings with a preset applied. Pairs, price data, credits and AI settings are kept. */
export function applyPreset(s: Settings, p: Preset): Settings {
  return {
    ...s,
    strategy: p.strategy,
    timeframe: p.timeframe,
    sessions: [...p.sessions],
    blockWeekend: p.blockWeekend ?? true,
    risk: { ...p.risk },
    params: { ...s.params, [p.strategy]: presetParams(p) },
  } as Settings;
}

/** True when the settings use exactly this preset (pairs do not count). */
export function presetMatches(p: Preset, s: Settings): boolean {
  const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const params = s.params[p.strategy] as Record<string, unknown>;
  const want = presetParams(p);
  return (
    s.strategy === p.strategy &&
    s.timeframe === p.timeframe &&
    s.blockWeekend === (p.blockWeekend ?? true) &&
    sameSet(s.sessions, p.sessions) &&
    (Object.keys(p.risk) as (keyof RiskSettings)[]).every((k) => s.risk[k] === p.risk[k]) &&
    Object.keys(want).every((k) => params[k] === want[k])
  );
}
