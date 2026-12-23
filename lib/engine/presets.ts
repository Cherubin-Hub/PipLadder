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
  /** Average result per trade in R, after an estimated spread, with half closed at TP1. */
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
    name: "1h Liquidity sweep (4h trend, 15min entry)",
    summary: "4h direction, 1h sweep and structure break, then a 15-minute rejection at the 50% pullback. Targets at 1:2 and 1:3.",
    why:
      "Trades only with the 4-hour trend. After price sweeps a daily, weekly, session, equal or swing level and closes back inside, it waits for a strong close beyond the nearest swing, then for a return to 50% of that move. It enters when a 15-minute candle rejects the 50% level, with the stop just past the sweep. No entry within 12 hours, or price past the stop or at TP1 first, cancels it. It lost money in testing: 0.12R per trade over six years (217 trades), and all four pairs lost. The second half was worse than the first (−0.21R against −0.03R).",
    bestFor: "Practising the full sweep routine on a demo account. Expect only 2 or 3 entries a month across four pairs.",
    strategy: "liquidity-sweep",
    timeframe: "1h",
    sessions: ["london", "newyork"],
    params: {
      usePd: true,
      usePw: true,
      useAsia: true,
      useSessions: true,
      useEq: true,
      useSwing: true,
      reclaimBars: 2,
      maxBreachAtr: 1.0,
      useTrendFilter: true,
      useStructureBreak: true,
      breakBars: 12,
      breakSwing: 2,
      minDisplacementAtr: 1,
      useFibLimit: true,
      limitExpiryBars: 12,
      useConfirm15m: true,
    },
    risk: { atrPeriod: 14, atrBuffer: 0.1, rr1: 2, rr2: 3, minRR: 2, maxSpreadPctOfRisk: 10, expiryBars: 48 },
    backtest: { period: "Nov 2020 to Dec 2026", trades: 217, winRate: 0.3, avgR: -0.12, maxDrawdownR: 33.9, halves: [-0.03, -0.21] },
  },
  {
    id: "daily-sweep",
    style: "swing",
    name: "Daily high/low sweep",
    summary: "Previous day high/low sweeps on 4-hour candles with the daily trend. Gives a limit entry, so there is time to place the order.",
    why:
      "Waits for a 4-hour candle to poke past yesterday's high or low and close back inside, trading only in the direction of the daily EMA 20/50 trend. The entry is a limit order at the middle of that candle; if price does not come back to it within 24 hours, or reaches TP1 first, the order is cancelled. All sessions stay on because 4-hour candles close around the clock, and every parameter can be tuned in Settings. Over six years it broke even after spread: gold and GBP/USD made a little (+0.08R each), EUR/USD (−0.06R) and USD/JPY (−0.13R) lost. The same rules entering at the candle close made +0.06R per trade over 773 trades, because a limit misses the moves that never come back.",
    bestFor: "People who can't watch the chart all day and prefer to place a limit order. Practise on a demo account.",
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
      useFibLimit: true,
      limitExpiryBars: 6,
    },
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Dec 2020 to Dec 2026", trades: 392, winRate: 0.41, avgR: -0.01, maxDrawdownR: 24.1, halves: [0.03, -0.05] },
  },
  {
    id: "balanced",
    style: "intraday",
    name: "Balanced intraday",
    summary: "Smart Money on 1-hour candles with a tighter stop and nearer targets.",
    why:
      "The stop sits 1 ATR past the order block or gap instead of 1.5, and the targets are 1.5× and 2.5× the risk, so more trades reach TP1 than in the classic setup and each win is smaller. Over six years it lost slightly after spread: USD/JPY and gold were a little positive, EUR/USD and GBP/USD lost.",
    bestFor: "Checking signals during the London and New York sessions.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["london", "newyork"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Oct 2020 to Dec 2026", trades: 3803, winRate: 0.41, avgR: -0.03, maxDrawdownR: 136.6, halves: [-0.06, 0.01] },
    comingSoon: true,
  },
  {
    id: "classic",
    style: "intraday",
    name: "Classic Smart Money",
    summary: "The app's default: the textbook Smart Money rules on 1-hour candles.",
    why:
      "As most Smart Money guides teach: a stop 1.5 ATR past the zone so normal noise does not hit it, and targets at 2× and 3× the risk. Fewer wins than Balanced, but each one pays more. Over six years it lost slightly after spread, and only USD/JPY made money.",
    bestFor: "Following the common 1:2 or better rule, with room for price to breathe.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["london", "newyork"],
    risk: CLASSIC,
    backtest: { period: "Oct 2020 to Dec 2026", trades: 3395, winRate: 0.37, avgR: -0.02, maxDrawdownR: 119, halves: [-0.05, 0.02] },
    comingSoon: true,
  },
  {
    id: "peak-hours",
    style: "intraday",
    name: "Peak hours only",
    summary: "Balanced intraday, limited to the London and New York overlap.",
    why:
      "Signals only while London and New York are both open, about 3 hours a day, when the market is busiest and spreads are tightest. About a third as many signals as Balanced. Over six years it had the best average and the smallest drop of the 1-hour setups, but the gain is too small to rule out luck.",
    bestFor: "Fewer signals, all in the same few hours of the day.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["overlap"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Oct 2020 to Dec 2026", trades: 1233, winRate: 0.43, avgR: 0.03, maxDrawdownR: 33.3, halves: [0.01, 0.04] },
    comingSoon: true,
  },
  {
    id: "around-the-clock",
    style: "intraday",
    name: "Around the clock",
    summary: "Balanced intraday with the Asia session added.",
    why:
      "Same stop and targets as Balanced, but signals also come during Asian hours, when gold and the yen are active. About a fifth more signals than Balanced. Over six years USD/JPY and gold made a little and EUR/USD and GBP/USD lost it again.",
    bestFor: "Getting signals at any time of day, not only in the European and American afternoon.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["asia", "london", "newyork"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Oct 2020 to Dec 2026", trades: 4617, winRate: 0.41, avgR: -0.01, maxDrawdownR: 101.4, halves: [-0.03, 0.02] },
    comingSoon: true,
  },
  {
    id: "london-only",
    style: "intraday",
    name: "London session",
    summary: "Balanced intraday, limited to London hours.",
    why:
      "London is the busiest session of the day, and many breaks of structure start at its open. About a quarter fewer signals than Balanced at a similar average per trade. Over six years it lost slightly after spread: USD/JPY and gold were positive, EUR/USD and GBP/USD lost.",
    bestFor: "Trading the European morning and afternoon only.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["london"],
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Oct 2020 to Dec 2026", trades: 2861, winRate: 0.41, avgR: -0.02, maxDrawdownR: 105.5, halves: [-0.06, 0.02] },
    comingSoon: true,
  },
  {
    id: "runner",
    style: "intraday",
    name: "Let it run",
    summary: "Classic Smart Money with a far second target and more time to reach it.",
    why:
      "Close half of the trade at TP1 (2× the risk), then let the rest run to 4× the risk. A trade may stay open up to 72 candles (3 days); with the default 48 the far target is often not reached in time. Fewer trades win, but the winners are bigger. Over six years it broke even, and only USD/JPY made money.",
    bestFor: "Holding trades overnight and accepting fewer, larger wins.",
    strategy: "smc",
    timeframe: "1h",
    sessions: ["london", "newyork"],
    risk: { ...CLASSIC, rr2: 4, expiryBars: 72 },
    backtest: { period: "Oct 2020 to Dec 2026", trades: 3124, winRate: 0.36, avgR: 0, maxDrawdownR: 112.5, halves: [-0.05, 0.04] },
    comingSoon: true,
  },
  {
    id: "swing",
    style: "swing",
    name: "Swing on 4-hour",
    summary: "Support and resistance breakouts and retests on 4-hour candles.",
    why:
      "Break-and-retest is usually traded on 4-hour or daily charts, where levels hold longer. Every session is on because 4-hour candles close around the clock, and a trade may stay open up to 48 candles (8 days). In the test it roughly broke even after spread. Watch zones on the dashboard are a Smart Money feature, so they stay empty.",
    bestFor: "Checking a few times a day instead of every hour.",
    strategy: "sr",
    timeframe: "4h",
    sessions: ALL_SESSIONS,
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Dec 2020 to Dec 2026", trades: 3140, winRate: 0.41, avgR: 0, maxDrawdownR: 43.5, halves: [0, 0] },
    comingSoon: true,
  },
  {
    id: "smart-money-swing",
    style: "swing",
    name: "Smart Money swing",
    summary: "Smart Money order blocks and gaps on 4-hour candles.",
    why:
      "The same rules as the intraday setups, applied to bigger moves: a stop 1 ATR past the zone, TP1 at 1.5× and TP2 at 3× the risk, every session on. In the test EUR/USD and USD/JPY made money, gold and GBP/USD lost, and the second half was weaker than the first.",
    bestFor: "Smart Money traders who check a few times a day and keep trades for days.",
    strategy: "smc",
    timeframe: "4h",
    sessions: ALL_SESSIONS,
    risk: { ...CLOSE_TO_STRUCTURE, rr2: 3 },
    backtest: { period: "Dec 2020 to Dec 2026", trades: 1110, winRate: 0.41, avgR: -0.01, maxDrawdownR: 39.2, halves: [0.02, -0.04] },
    comingSoon: true,
  },
  {
    id: "trend-swing",
    style: "swing",
    name: "Trend swing",
    summary: "EMA 12/26 trend with RSI pullbacks on 4-hour candles.",
    why:
      "Enters in the direction of the 12 and 26 EMA trend (the pair behind MACD) when RSI pulls back to 50, with a stop 1 ATR away and targets at 1.5× and 2.5× the risk. Over six years it roughly broke even: gold made money (+0.13R), the currency pairs were flat or lost a little, and the first three years lost. Trend rules lose in sideways markets.",
    bestFor: "Following clear trends a few times a day.",
    strategy: "ema-rsi",
    timeframe: "4h",
    sessions: ALL_SESSIONS,
    params: { fast: 12, slow: 26 },
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Dec 2020 to Dec 2026", trades: 863, winRate: 0.46, avgR: 0.01, maxDrawdownR: 40.5, halves: [-0.07, 0.09] },
    comingSoon: true,
  },
  {
    id: "daily-trend",
    style: "position",
    name: "Daily trend",
    summary: "EMA 20/50 trend with RSI pullbacks on daily candles.",
    why:
      "The slowest setup: one candle a day, a trade may stay open up to 48 days, and weekend candles count because the daily candle closes at midnight UTC. Tested over 18 years. It lost slightly from 2009 to 2017 and did better since, and EUR/USD and GBP/USD were flat, so expect long stretches without progress.",
    bestFor: "Checking once a day and holding for weeks.",
    strategy: "ema-rsi",
    timeframe: "1day",
    sessions: ALL_SESSIONS,
    blockWeekend: false,
    risk: CLOSE_TO_STRUCTURE,
    backtest: { period: "Dec 2008 to Dec 2026", trades: 278, winRate: 0.49, avgR: 0.06, maxDrawdownR: 11.4, halves: [-0.03, 0.15] },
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
