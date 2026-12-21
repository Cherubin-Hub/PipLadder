/**
 * Backtest each strategy on reproducible synthetic data through the SAME evaluate() +
 * tracker code the live engine uses. A sanity check of the rules, not a profitability
 * claim: synthetic random-walk data has no real edge to find.
 *
 *   npm run backtest -- [bars=4000] [pair=EUR/USD] [tf=15min]
 */
import { evaluate } from "../lib/engine/evaluate";
import { DEFAULT_SETTINGS, STRATEGY_IDS, type Settings, type Signal } from "../lib/engine/schema";
import { computeStats, updateSignal } from "../lib/engine/tracker";
import { TF_SECONDS, type Timeframe } from "../lib/engine/types";
import { SyntheticMarket } from "../lib/market/synthetic";

const bars = Number(process.argv[2] ?? 4000);
const pair = process.argv[3] ?? "EUR/USD";
const tf = (process.argv[4] ?? "15min") as Timeframe;
const tfSec = TF_SECONDS[tf];
const end = Math.floor(Date.UTC(2026, 11, 14) / 1000);

console.log(`Backtest: ${pair} ${tf}, ${bars} synthetic bars, default risk rules (seeded, reproducible)\n`);
console.log("strategy   signals  closed  win%   avgR   totalR");

for (const strategy of STRATEGY_IDS) {
  const settings: Settings = { ...DEFAULT_SETTINGS, strategy, timeframe: tf, blockWeekend: false };
  const candles = new SyntheticMarket(pair, 7).history(bars, end, tfSec);
  const all: Signal[] = [];
  let active: Signal[] = [];

  for (let i = 300; i < candles.length; i++) {
    const bar = candles[i];
    // track open signals on this bar first (never on their own trigger bar)
    active = active.flatMap((s) => {
      const next = updateSignal(s, { high: bar.high, low: bar.low, close: bar.close, time: bar.time + tfSec, isBarClose: true }, settings.risk.expiryBars);
      const cur = next ?? s;
      Object.assign(all.find((x) => x.id === s.id)!, cur);
      return cur.active ? [cur] : [];
    });

    const res = evaluate(pair, candles.slice(Math.max(0, i - 500), i + 1), settings);
    if (res.kind !== "signal" || active.some((a) => a.direction === res.levels.direction)) continue;
    const s: Signal = {
      id: `${strategy}-${i}`, pair, timeframe: tf, strategy, setup: res.raw.setup, ...res.levels,
      confidence_score: res.confidence, confidence_reason: "", reason_source: "template", indicators: {},
      created_at: new Date((bar.time + tfSec) * 1000).toISOString(), bar_time: bar.time, feed: "demo", order: "market", valid_until: null, close_at_valid_until: true, filled_at: null, setup_key: null,
      status: "open", active: true, closed_at: null, result_r: null, bars_open: 0,
    };
    all.push({ ...s });
    active.push(s);
  }

  const st = computeStats(all);
  console.log(
    `${strategy.padEnd(10)} ${String(st.total).padStart(7)} ${String(st.closed).padStart(7)} ${(st.winRate != null ? (st.winRate * 100).toFixed(0) + "%" : "-").padStart(5)} ${String(st.avgR ?? "-").padStart(6)} ${String(st.totalR).padStart(8)}`,
  );
}
