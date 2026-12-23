/**
 * Backtest on REAL Twelve Data history, through the same evaluate() + tracker code the live
 * engine uses. History is downloaded once and cached in data/history/, so re-runs cost no
 * credits. Results are after an estimated spread cost and split into two halves of time,
 * so a result that only holds in one half stands out.
 *
 *   npm run backtest:real                      # default pairs and timeframes
 *   npm run backtest:real -- --refresh         # re-download history
 *   npm run backtest:real -- --pairs=EUR/USD,XAU/USD --tfs=1h,4h
 *
 * Needs TWELVEDATA_API_KEY in .env.local. Not a profitability promise: past behaviour of
 * simple rules on a few months of data says little about the future.
 */
import fs from "node:fs";
import path from "node:path";
import { aggregate, planSetup, trendBias } from "../lib/engine/dayplan";
import { nyCloseAfter } from "../lib/engine/sessions";
import { evaluate } from "../lib/engine/evaluate";
import { instrument, toPips } from "../lib/engine/pips";
import { DEFAULT_SETTINGS, SESSIONS, STRATEGY_IDS, type Settings, type Signal, type StrategyId } from "../lib/engine/schema";
import { checkInvariants } from "../lib/engine/risk";
import { updateSignal } from "../lib/engine/tracker";
import { TF_SECONDS, type Candle, type Timeframe } from "../lib/engine/types";

// ---------- args ----------
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const refresh = process.argv.includes("--refresh");
const PAIRS = (arg("pairs") ?? "EUR/USD,GBP/USD,USD/JPY,XAU/USD").split(",");
const TFS = (arg("tfs") ?? "15min,1h,4h,1day").split(",") as Timeframe[];
/** 5000-bar pages to fetch per timeframe (1 credit each). */
const PAGES: Partial<Record<Timeframe, number>> = { "15min": 30, "1h": 8, "4h": 2, "1day": 1 };

const ROOT = process.cwd();
const CACHE = path.join(ROOT, "data", "history");
const OUT = path.join(ROOT, "data", "backtest-real.json");

function apiKey(): string {
  const line = fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/).find((l) => l.startsWith("TWELVEDATA_API_KEY="));
  const key = line?.slice("TWELVEDATA_API_KEY=".length).trim();
  if (!key) throw new Error("TWELVEDATA_API_KEY is missing in .env.local");
  return key;
}

// ---------- download (paced; the running app shares the 8 credits/min limit) ----------
const CREDITS_PER_MIN = 5;
const spent: number[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function takeCredit() {
  for (;;) {
    const now = Date.now();
    while (spent.length && now - spent[0] >= 60_000) spent.shift();
    if (spent.length < CREDITS_PER_MIN) return void spent.push(now);
    await sleep(60_000 - (now - spent[0]) + 250);
  }
}

interface TdValue { datetime: string; open: string; high: string; low: string; close: string }
const parseTime = (s: string) => Math.floor(Date.parse(s.replace(" ", "T") + (s.length <= 10 ? "T00:00:00Z" : "Z")) / 1000);
const fmt = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 19).replace("T", " ");

async function fetchPage(key: string, pair: string, tf: Timeframe, endTime?: number): Promise<Candle[]> {
  const qs = new URLSearchParams({ symbol: pair, interval: tf, outputsize: "5000", timezone: "UTC", order: "asc" });
  if (endTime) qs.set("end_date", fmt(endTime));
  for (let attempt = 0; ; attempt++) {
    await takeCredit();
    const res = await fetch(`https://api.twelvedata.com/time_series?${qs}`, { headers: { Authorization: `apikey ${key}` } });
    const json = (await res.json()) as { values?: TdValue[]; status?: string; code?: number; message?: string };
    if (json.code === 429 && attempt < 3) {
      console.log("  rate limited by Twelve Data; waiting 65 s");
      await sleep(65_000);
      continue;
    }
    if (json.status === "error") throw new Error(`Twelve Data ${json.code}: ${json.message}`);
    return (json.values ?? [])
      .map((v) => ({ time: parseTime(v.datetime), open: +v.open, high: +v.high, low: +v.low, close: +v.close }))
      .filter((c) => [c.open, c.high, c.low, c.close].every(Number.isFinite));
  }
}

async function history(key: string | null, pair: string, tf: Timeframe): Promise<Candle[]> {
  const file = path.join(CACHE, `${pair.replace("/", "")}_${tf}.json`);
  if (!refresh && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  if (!key) throw new Error("no API key");
  const byTime = new Map<number, Candle>();
  let end: number | undefined;
  for (let p = 0; p < (PAGES[tf] ?? 1); p++) {
    const page = await fetchPage(key, pair, tf, end);
    if (!page.length) break;
    for (const c of page) byTime.set(c.time, c);
    end = page[0].time - TF_SECONDS[tf];
    process.stdout.write(`  ${pair} ${tf}: page ${p + 1}, ${byTime.size} bars\n`);
    if (page.length < 4900) break; // reached the start of available history
  }
  const candles = [...byTime.values()].sort((a, b) => a.time - b.time);
  // The newest bar may still be forming; drop it.
  const last = candles.at(-1);
  if (last && last.time + TF_SECONDS[tf] > Date.now() / 1000) candles.pop();
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(candles));
  return candles;
}

// ---------- simulation (same loop as the live engine: track first, then evaluate) ----------
interface Trade { time: number; r: number; net: number }

/**
 * "close": enter at the trigger bar's close with the published stop and targets — what a
 * user acting on the signal can actually do. "published": trust the signal's own entry,
 * which for SMC is a zone midpoint the bar already traded through (optimistic).
 */
type Fill = "close" | "published";

function simulate(pair: string, tf: Timeframe, candles: Candle[], strategy: StrategyId, settings: Settings, fill: Fill = "close"): Trade[] {
  const tfSec = TF_SECONDS[tf];
  const spread = instrument(pair).typicalSpreadPips;
  let active: Signal[] = [];
  const trades: Trade[] = [];
  const close = (s: Signal) => {
    const riskPips = toPips(pair, Math.abs(s.entry - s.stop_loss));
    const r = s.result_r ?? 0;
    trades.push({ time: s.bar_time, r, net: r - spread / riskPips }); // one spread per round trip
  };

  for (let i = 300; i < candles.length; i++) {
    const bar = candles[i];
    active = active.flatMap((s) => {
      const cur = updateSignal(s, { high: bar.high, low: bar.low, close: bar.close, time: bar.time + tfSec, isBarClose: true }, settings.risk.expiryBars) ?? s;
      if (!cur.active) close(cur);
      return cur.active ? [cur] : [];
    });
    const res = evaluate(pair, candles.slice(Math.max(0, i - 500), i + 1), settings, tf);
    if (res.kind !== "signal" || active.some((a) => a.direction === res.levels.direction)) continue;
    const levels = fill === "close" ? { ...res.levels, entry: bar.close } : res.levels;
    // At the close, price may already be past TP1 or too close to the stop: no trade possible.
    if (checkInvariants(levels)) continue;
    active.push({
      id: `${i}`, pair, timeframe: tf, strategy, setup: res.raw.setup, ...levels,
      confidence_score: res.confidence, confidence_reason: "", reason_source: "template", indicators: {},
      created_at: new Date((bar.time + tfSec) * 1000).toISOString(), bar_time: bar.time, feed: "twelvedata", order: "market", valid_until: null, close_at_valid_until: true, filled_at: null, setup_key: null,
      status: "open", active: true, closed_at: null, result_r: null, bars_open: 0,
    });
  }
  return trades; // signals still open at the end are left out
}

/**
 * Day plan: after each closed 1h bar, post an SMC limit order (4h trend filter) valid until
 * the New York close. Unfilled orders are cancelled and are not trades. Same tracker as live.
 */
function simulateDayPlan(pair: string, candles: Candle[], settings: Settings): { trades: Trade[]; posted: number } {
  const spread = instrument(pair).typicalSpreadPips;
  let active: Signal[] = [];
  const trades: Trade[] = [];
  const used = new Set<string>();
  let posted = 0;
  for (let i = 300; i < candles.length; i++) {
    const bar = candles[i];
    const end = bar.time + 3600;
    active = active.flatMap((s) => {
      const cur = updateSignal(s, { high: bar.high, low: bar.low, close: bar.close, time: end, start: bar.time, isBarClose: true }, settings.risk.expiryBars) ?? s;
      if (!cur.active && cur.status !== "cancelled") {
        const r = cur.result_r ?? 0;
        trades.push({ time: cur.bar_time, r, net: r - spread / toPips(pair, Math.abs(cur.entry - cur.stop_loss)) });
      }
      return cur.active ? [cur] : [];
    });
    const res = planSetup(pair, candles.slice(Math.max(0, i - 500), i + 1), settings, end);
    if (res.kind !== "setup" || used.has(res.key) || active.some((a) => a.direction === res.levels.direction)) continue;
    used.add(res.key);
    posted++;
    active.push({
      id: `${i}`, pair, timeframe: "1h", strategy: "smc", setup: res.raw.setup, ...res.levels,
      confidence_score: res.confidence, confidence_reason: "", reason_source: "template", indicators: {},
      created_at: new Date(end * 1000).toISOString(), bar_time: bar.time, feed: "twelvedata", order: "limit",
      valid_until: new Date(res.validUntil * 1000).toISOString(), close_at_valid_until: true, filled_at: null, setup_key: res.key,
      status: "pending", active: true, closed_at: null, result_r: null, bars_open: 0,
    });
  }
  return { trades, posted };
}

/**
 * Confirmed SMC on 1h: enter at the close of the candle that returns into the zone and closes
 * back out of it (the plain SMC strategy), optionally only with the 4h trend, optionally
 * closed at the New York close instead of after `expiryBars`.
 */
function simulateConfirmed(pair: string, candles: Candle[], settings: Settings, useBias: boolean, dayEnd: boolean): Trade[] {
  const spread = instrument(pair).typicalSpreadPips;
  let active: Signal[] = [];
  const trades: Trade[] = [];
  for (let i = 300; i < candles.length; i++) {
    const bar = candles[i];
    const end = bar.time + 3600;
    active = active.flatMap((s) => {
      const cur = updateSignal(s, { high: bar.high, low: bar.low, close: bar.close, time: end, start: bar.time, isBarClose: true }, settings.risk.expiryBars) ?? s;
      if (!cur.active) {
        const r = cur.result_r ?? 0;
        trades.push({ time: cur.bar_time, r, net: r - spread / toPips(pair, Math.abs(cur.entry - cur.stop_loss)) });
      }
      return cur.active ? [cur] : [];
    });
    const window = candles.slice(Math.max(0, i - 500), i + 1);
    const res = evaluate(pair, window, settings, "1h");
    if (res.kind !== "signal" || active.some((a) => a.direction === res.levels.direction)) continue;
    if (useBias) {
      const b = trendBias(aggregate(window, 14400, 3600), settings.dayplan.biasFast, settings.dayplan.biasSlow);
      if (b !== (res.levels.direction === "BUY" ? "up" : "down")) continue;
    }
    const levels = { ...res.levels, entry: bar.close };
    if (checkInvariants(levels)) continue;
    const until = nyCloseAfter(end);
    if (dayEnd && (until - end) / 3600 <= settings.dayplan.lastEntryHours) continue;
    active.push({
      id: `${i}`, pair, timeframe: "1h", strategy: "smc", setup: res.raw.setup, ...levels,
      confidence_score: res.confidence, confidence_reason: "", reason_source: "template", indicators: {},
      created_at: new Date(end * 1000).toISOString(), bar_time: bar.time, feed: "twelvedata", order: "market",
      valid_until: dayEnd ? new Date(until * 1000).toISOString() : null, close_at_valid_until: true, filled_at: null, setup_key: null,
      status: "open", active: true, closed_at: null, result_r: null, bars_open: 0,
    });
  }
  return trades;
}

interface Summary { trades: number; winRate: number | null; avgR: number | null; avgNet: number | null; totalNet: number; maxDD: number; pf: number | null; half1: number | null; half2: number | null }

function summarize(trades: Trade[], split: number): Summary {
  const round = (x: number) => Math.round(x * 100) / 100;
  const avg = (xs: number[]) => (xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  const sorted = [...trades].sort((a, b) => a.time - b.time);
  let eq = 0, peak = 0, maxDD = 0;
  for (const t of sorted) {
    eq += t.net;
    peak = Math.max(peak, eq);
    maxDD = Math.max(maxDD, peak - eq);
  }
  const gains = trades.filter((t) => t.net > 0).reduce((a, t) => a + t.net, 0);
  const losses = -trades.filter((t) => t.net < 0).reduce((a, t) => a + t.net, 0);
  return {
    trades: trades.length,
    winRate: trades.length ? round(trades.filter((t) => t.r > 0).length / trades.length) : null,
    avgR: avg(trades.map((t) => t.r)),
    avgNet: avg(trades.map((t) => t.net)),
    totalNet: round(eq),
    maxDD: round(maxDD),
    pf: losses > 0 ? round(gains / losses) : null,
    half1: avg(trades.filter((t) => t.time < split).map((t) => t.net)),
    half2: avg(trades.filter((t) => t.time >= split).map((t) => t.net)),
  };
}

// ---------- main ----------
async function main() {
  let key: string | null = null;
  try {
    key = apiKey();
  } catch {
    /* fine if everything is cached */
  }
  console.log(`Real-data backtest: ${PAIRS.join(", ")} on ${TFS.join(", ")}`);
  console.log("Downloading or loading cached history...");
  const data = new Map<string, Candle[]>();
  for (const tf of TFS) for (const pair of PAIRS) data.set(`${pair}|${tf}`, await history(key, pair, tf));

  const results: Record<string, unknown>[] = [];
  for (const tf of TFS) {
    // Sessions are judged at the candle close. A 4h/daily close often falls outside
    // London/New York, so those timeframes run with every session allowed.
    const sessions = TF_SECONDS[tf] >= TF_SECONDS["4h"] ? [...SESSIONS] : DEFAULT_SETTINGS.sessions;
    const spans = PAIRS.map((p) => data.get(`${p}|${tf}`)!).filter((c) => c.length > 300);
    if (!spans.length) continue;
    const from = Math.min(...spans.map((c) => c[300].time));
    const to = Math.max(...spans.map((c) => c.at(-1)!.time));
    const split = Math.floor((from + to) / 2);
    const days = Math.round((to - from) / 86400);
    console.log(`\n=== ${tf}: ${fmt(from).slice(0, 10)} to ${fmt(to).slice(0, 10)} (${days} days), sessions: ${sessions.join("/")} ===`);
    console.log("strategy  trades  win%  avgR  netR/trade  totalNetR  maxDD  PF    1st half  2nd half");
    const runs: [StrategyId, Fill, string][] = [
      ...STRATEGY_IDS.map((id) => [id, "close", id] as [StrategyId, Fill, string]),
    ];
    for (const [strategy, fill, label] of runs) {
      const settings: Settings = { ...DEFAULT_SETTINGS, strategy, timeframe: tf, sessions };
      const perPair: Record<string, Summary> = {};
      const all: Trade[] = [];
      for (const pair of PAIRS) {
        const t = simulate(pair, tf, data.get(`${pair}|${tf}`)!, strategy, settings, fill);
        perPair[pair] = summarize(t, split);
        all.push(...t);
      }
      const s = summarize(all, split);
      const f = (x: number | null, w: number) => String(x ?? "-").padStart(w);
      console.log(
        `${label.padEnd(9)} ${f(s.trades, 6)} ${(s.winRate != null ? Math.round(s.winRate * 100) + "%" : "-").padStart(5)} ${f(s.avgR, 5)} ${f(s.avgNet, 11)} ${f(s.totalNet, 10)} ${f(s.maxDD, 6)} ${f(s.pf, 5)} ${f(s.half1, 9)} ${f(s.half2, 9)}`,
      );
      results.push({ tf, strategy, fill, from: fmt(from), to: fmt(to), sessions, total: s, perPair });
    }
  }
  if (TFS.includes("1h")) {
    const spans = PAIRS.map((p) => data.get(`${p}|1h`)!).filter((c) => c.length > 300);
    const from = Math.min(...spans.map((c) => c[300].time));
    const to = Math.max(...spans.map((c) => c.at(-1)!.time));
    const split = Math.floor((from + to) / 2);
    console.log(`\n=== Day plan (1h SMC limit orders, valid until the NY close): ${fmt(from).slice(0, 10)} to ${fmt(to).slice(0, 10)} ===`);
    console.log("variant        posted  filled  trades  win%  avgR  netR/trade  totalNetR  maxDD  PF    1st half  2nd half");
    for (const useBias of [true, false]) {
      const settings: Settings = { ...DEFAULT_SETTINGS, dayplan: { ...DEFAULT_SETTINGS.dayplan, useBias } };
      const perPair: Record<string, Summary & { posted: number }> = {};
      const all: Trade[] = [];
      let posted = 0;
      for (const pair of PAIRS) {
        const out = simulateDayPlan(pair, data.get(`${pair}|1h`)!, settings);
        perPair[pair] = { ...summarize(out.trades, split), posted: out.posted };
        posted += out.posted;
        all.push(...out.trades);
      }
      const s = summarize(all, split);
      const f = (x: number | null, w: number) => String(x ?? "-").padStart(w);
      const label = useBias ? "4h trend on" : "4h trend off";
      console.log(
        `${label.padEnd(14)} ${f(posted, 6)} ${(Math.round((s.trades / Math.max(1, posted)) * 100) + "%").padStart(7)} ${f(s.trades, 7)} ${(s.winRate != null ? Math.round(s.winRate * 100) + "%" : "-").padStart(5)} ${f(s.avgR, 5)} ${f(s.avgNet, 11)} ${f(s.totalNet, 10)} ${f(s.maxDD, 6)} ${f(s.pf, 5)} ${f(s.half1, 9)} ${f(s.half2, 9)}`,
      );
      for (const [p, ps] of Object.entries(perPair)) {
        console.log(`   ${p.padEnd(11)} ${f(ps.posted, 6)} ${"".padStart(7)} ${f(ps.trades, 7)} ${(ps.winRate != null ? Math.round(ps.winRate * 100) + "%" : "-").padStart(5)} ${f(ps.avgR, 5)} ${f(ps.avgNet, 11)} ${f(ps.totalNet, 10)} ${f(ps.maxDD, 6)} ${f(ps.pf, 5)} ${f(ps.half1, 9)} ${f(ps.half2, 9)}`);
      }
      results.push({ tf: "1h", strategy: "dayplan", useBias, from: fmt(from), to: fmt(to), posted, total: s, perPair });
    }
    console.log("\n=== Confirmed SMC entries on 1h (enter at the close of the confirming candle) ===");
    console.log("variant                    trades  win%  avgR  netR/trade  totalNetR  maxDD  PF    1st half  2nd half");
    for (const [useBias, dayEnd] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      const settings: Settings = { ...DEFAULT_SETTINGS, strategy: "smc", timeframe: "1h" };
      const perPair: Record<string, Summary> = {};
      const all: Trade[] = [];
      for (const pair of PAIRS) {
        const t = simulateConfirmed(pair, data.get(`${pair}|1h`)!, settings, useBias, dayEnd);
        perPair[pair] = summarize(t, split);
        all.push(...t);
      }
      const s = summarize(all, split);
      const f = (x: number | null, w: number) => String(x ?? "-").padStart(w);
      const label = `${useBias ? "4h trend" : "no filter"}, ${dayEnd ? "NY close exit" : "48-bar expiry"}`;
      console.log(`${label.padEnd(26)} ${f(s.trades, 6)} ${(s.winRate != null ? Math.round(s.winRate * 100) + "%" : "-").padStart(5)} ${f(s.avgR, 5)} ${f(s.avgNet, 11)} ${f(s.totalNet, 10)} ${f(s.maxDD, 6)} ${f(s.pf, 5)} ${f(s.half1, 9)} ${f(s.half2, 9)}   per pair: ${Object.entries(perPair).map(([p, x]) => `${p.slice(0, 3)} ${x.avgNet}`).join(", ")}`);
      results.push({ tf: "1h", strategy: "smc-confirmed", useBias, dayEnd, total: s, perPair });
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  console.log(`\nR = multiples of the risk per trade. Net = after an estimated spread per trade (${PAIRS.map((p) => `${p} ${instrument(p).typicalSpreadPips}p`).join(", ")}).`);
  console.log("Entries are at the signal bar's close (every strategy now publishes that entry).");
  console.log(`Per-pair details: ${path.relative(ROOT, OUT)}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
