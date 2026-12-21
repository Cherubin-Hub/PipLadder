/**
 * Watch-zone test (cached real 1h history, no API credits).
 *
 * After each closed 1h candle, list every fresh SMC zone (FVG / order block left by the latest
 * break of structure, midpoint not yet revisited, within N ATR of price). Then run the normal
 * SMC strategy (confirmed entry at the candle close) and ask: was that signal's zone already
 * on the list before it fired, and how far ahead? Trades are scored like the live app
 * (48-bar expiry, spread deducted).
 *
 *   npx tsx scripts/backtest-watchzones.ts [--pairs=EUR/USD,...] [--dist=3]
 */
import fs from "node:fs";
import path from "node:path";
import { evaluate } from "../lib/engine/evaluate";
import { instrument, toPips } from "../lib/engine/pips";
import { checkInvariants } from "../lib/engine/risk";
import { DEFAULT_SETTINGS, type Settings, type Signal } from "../lib/engine/schema";
import { updateSignal } from "../lib/engine/tracker";
import { findWatchZones } from "../lib/engine/watchzones";
import type { Candle } from "../lib/engine/types";

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
const PAIRS = (arg("pairs") ?? "EUR/USD,GBP/USD,USD/JPY,XAU/USD").split(",");
const MAX_DIST_ATR = Number(arg("dist") ?? 3);
const ROOT = path.resolve(__dirname, "..");
const WINDOW = 500;

/** The list a trader would see after the last candle of `c`. */
const watchZones = (pair: string, c: Candle[], s: Settings) =>
  findWatchZones(pair, c, s, MAX_DIST_ATR).map((z) => ({ key: `${z.direction}:${z.lo}:${z.hi}` }));

interface Trade { net: number; announced: boolean; lead: number }

function run(pair: string, candles: Candle[]) {
  const settings: Settings = { ...DEFAULT_SETTINGS, strategy: "smc", timeframe: "1h" };
  const spread = instrument(pair).typicalSpreadPips;
  const firstSeen = new Map<string, number>(); // zone key -> bar index first listed
  const lastSeen = new Map<string, number>();
  const triggered = new Set<string>();
  let listedBars = 0, zoneBarCount = 0;
  let active: (Signal & { announced: boolean; lead: number })[] = [];
  const trades: Trade[] = [];
  let prev: { key: string }[] = [];

  for (let i = 300; i < candles.length; i++) {
    const bar = candles[i];
    active = active.flatMap((s) => {
      const cur = updateSignal(s, { high: bar.high, low: bar.low, close: bar.close, time: bar.time + 3600, isBarClose: true }, settings.risk.expiryBars);
      const next = cur ? { ...s, ...cur } : s;
      if (!next.active) trades.push({ net: (next.result_r ?? 0) - spread / toPips(pair, Math.abs(next.entry - next.stop_loss)), announced: s.announced, lead: s.lead });
      return next.active ? [next] : [];
    });

    const window = candles.slice(Math.max(0, i - WINDOW), i + 1);
    const res = evaluate(pair, window, settings, "1h");
    if (res.kind === "signal" && !active.some((a) => a.direction === res.levels.direction)) {
      const levels = { ...res.levels, entry: bar.close };
      if (!checkInvariants(levels)) {
        const ind = res.raw.indicators;
        const key = `${res.levels.direction}:${ind.zoneLo}:${ind.zoneHi}`;
        const announced = prev.some((z) => z.key === key);
        const lead = announced ? i - firstSeen.get(key)! : 0;
        if (announced) triggered.add(key);
        active.push({
          id: `${i}`, pair, timeframe: "1h", strategy: "smc", setup: res.raw.setup, ...levels,
          confidence_score: res.confidence, confidence_reason: "", reason_source: "template", indicators: {},
          created_at: new Date((bar.time + 3600) * 1000).toISOString(), bar_time: bar.time, feed: "twelvedata",
          order: "market", valid_until: null, close_at_valid_until: true, filled_at: null, setup_key: null,
          status: "open", active: true, closed_at: null, result_r: null, bars_open: 0, announced, lead,
        });
      }
    }

    // The list a trader would see after this candle, used for the NEXT candle's signal.
    prev = watchZones(pair, window, settings);
    if (prev.length) listedBars++;
    zoneBarCount += prev.length;
    for (const z of prev) {
      if (!firstSeen.has(z.key)) firstSeen.set(z.key, i);
      lastSeen.set(z.key, i);
    }
  }
  const bars = candles.length - 300;
  return { trades, zones: firstSeen.size, triggered: triggered.size, bars, listedBars, avgZones: zoneBarCount / bars, durations: [...firstSeen].map(([k, f]) => lastSeen.get(k)! - f + 1) };
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : "-");

console.log(`Watch-zone test on cached 1h history, zones within ${MAX_DIST_ATR} ATR of price\n`);
console.log("pair      signals  announced  lead median/avg (h)  net R: announced / not   zones listed  became signals  hours with a zone  zone life median (h)");
const all: Trade[] = [];
let tz = 0, tt = 0;
for (const pair of PAIRS) {
  const file = path.join(ROOT, "data", "history", `${pair.replace("/", "")}_1h.json`);
  const out = run(pair, JSON.parse(fs.readFileSync(file, "utf8")));
  const t = out.trades;
  const ann = t.filter((x) => x.announced);
  all.push(...t);
  tz += out.zones;
  tt += out.triggered;
  console.log(
    `${pair.padEnd(9)} ${String(t.length).padStart(7)} ${(Math.round((ann.length / t.length) * 100) + "%").padStart(10)} ${`${med(ann.map((x) => x.lead))} / ${r2(avg(ann.map((x) => x.lead)))}`.padStart(19)} ${`${r2(avg(ann.map((x) => x.net)))} / ${r2(avg(t.filter((x) => !x.announced).map((x) => x.net)))}`.padStart(24)} ${String(out.zones).padStart(13)} ${(Math.round((out.triggered / out.zones) * 100) + "%").padStart(15)} ${(Math.round((out.listedBars / out.bars) * 100) + "%").padStart(18)} ${String(med(out.durations)).padStart(21)}`,
  );
}
const ann = all.filter((x) => x.announced);
console.log(
  `\nAll pairs: ${all.length} signals, ${Math.round((ann.length / all.length) * 100)}% announced in advance ` +
    `(median ${med(ann.map((x) => x.lead))} h ahead, ${Math.round((ann.filter((x) => x.lead >= 3).length / all.length) * 100)}% of signals with 3+ h warning). ` +
    `Net R/trade announced ${r2(avg(ann.map((x) => x.net)))}, not announced ${r2(avg(all.filter((x) => !x.announced).map((x) => x.net)))}. ` +
    `${tz} zones listed, ${Math.round((tt / tz) * 100)}% became a signal.`,
);
