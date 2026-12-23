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

export type PresetStyle = "intraday" | "swing";

export const STYLE_NAME: Record<PresetStyle, string> = {
  intraday: "Intraday",
  swing: "Swing",
};

export interface Preset {
  id: string;
  name: string;
  /** How long trades usually last: hours (intraday) or days (swing). */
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
}

const CLOSE_TO_STRUCTURE: RiskSettings = { atrPeriod: 14, atrBuffer: 1, rr1: 1.5, rr2: 2.5, minRR: 1.5, maxSpreadPctOfRisk: 10, expiryBars: 48 };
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

/** Used until someone saves their own settings: the Daily high/low sweep. */
export const STARTING_SETTINGS: Settings = applyPreset(DEFAULT_SETTINGS, presetById("daily-sweep")!);
