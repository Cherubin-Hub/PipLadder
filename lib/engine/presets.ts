import { DEFAULT_SETTINGS, type RiskSettings, type SessionName, type Settings, type StrategyId } from "./schema";
import type { Timeframe } from "./types";

/**
 * Recommended setups shown on the Settings page. Each one sets the strategy (with its default
 * parameters), timeframe, sessions and risk rules; pairs, price data and AI settings are left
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

export interface Preset {
  id: string;
  name: string;
  /** One line: what the setup is. */
  summary: string;
  /** Why it is shaped this way and what it gives up. */
  why: string;
  bestFor: string;
  strategy: StrategyId;
  timeframe: Timeframe;
  sessions: SessionName[];
  risk: RiskSettings;
  backtest: PresetBacktest;
}

const CLOSE_TO_STRUCTURE: RiskSettings = { atrPeriod: 14, atrBuffer: 1, rr1: 1.5, rr2: 2.5, minRR: 1.5, maxSpreadPctOfRisk: 10, expiryBars: 48 };
const CLASSIC: RiskSettings = { atrPeriod: 14, atrBuffer: 1.5, rr1: 2, rr2: 3, minRR: 2, maxSpreadPctOfRisk: 10, expiryBars: 48 };

export const PRESETS: Preset[] = [
  {
    id: "balanced",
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
  },
  {
    id: "classic",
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
  },
  {
    id: "peak-hours",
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
  },
  {
    id: "swing",
    name: "Swing on 4-hour",
    summary: "Support and resistance breakouts and retests on 4-hour candles.",
    why:
      "Break-and-retest is usually traded on 4-hour or daily charts, where levels hold longer. Every session is on because 4-hour candles close around the clock, and a trade may stay open up to 48 candles (8 days). Watch zones on the dashboard are a Smart Money feature, so they stay empty.",
    bestFor: "Checking a few times a day instead of every hour.",
    strategy: "sr",
    timeframe: "4h",
    sessions: ["asia", "london", "newyork", "overlap"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "May 2024 to Dec 2026", trades: 1411, winRate: 0.41, avgR: 0.2, maxDrawdownR: 14.2, halves: [0.18, 0.21] },
  },
];

export const presetById = (id: string): Preset | undefined => PRESETS.find((p) => p.id === id);

/** The settings with a preset filled in. Pairs, price data, AI and credit settings are kept. */
export function applyPreset(s: Settings, p: Preset): Settings {
  return {
    ...s,
    strategy: p.strategy,
    timeframe: p.timeframe,
    sessions: [...p.sessions],
    blockWeekend: true,
    risk: { ...p.risk },
    params: { ...s.params, [p.strategy]: { ...DEFAULT_SETTINGS.params[p.strategy] } },
  };
}

/** True when the settings use exactly this preset (pairs and other settings are ignored). */
export function presetMatches(p: Preset, s: Settings): boolean {
  const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const params = s.params[p.strategy] as Record<string, unknown>;
  const defaults = DEFAULT_SETTINGS.params[p.strategy] as Record<string, unknown>;
  return (
    s.strategy === p.strategy &&
    s.timeframe === p.timeframe &&
    s.blockWeekend &&
    sameSet(s.sessions, p.sessions) &&
    (Object.keys(p.risk) as (keyof RiskSettings)[]).every((k) => s.risk[k] === p.risk[k]) &&
    Object.keys(defaults).every((k) => params[k] === defaults[k])
  );
}
