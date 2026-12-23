/**
 * Try your own settings on REAL cached Twelve Data history and compare them with the app's
 * defaults, through the same evaluate() + tracker code the live engine uses. Costs no
 * credits: it only reads data/history/ (run `npm run history` once to download it).
 *
 *   npm run backtest:settings -- --buffer=1 --rr1=1.5 --rr2=2.5 --minrr=1.5
 *   npm run backtest:settings -- --preset=daily-sweep  # a setup from the Setups page
 *
 * Options (leave any out to keep the default; with --preset, the preset is the starting point):
 *   --preset=<id>   one of the ids in lib/engine/presets.ts (intraday-sweep or daily-sweep)
 *   --tf=15min|1h|4h|1day   --pairs=EUR/USD,XAU/USD
 *   --sessions=asia,london,newyork,overlap   --weekend=on|off
 *   --atr=14  --buffer=1.5  --rr1=2  --rr2=3  --minrr=2  --spread=10  --expire=48
 *   Sweep: --swing=3 --pd=on|off --pw=on|off --asia=on|off --eq=on|off --swings=on|off --reclaim=2 --breach=1 --trend=on|off --biasfast=20 --biasslow=50 --fiblimit=on|off --limitexp=6
 *          --break=on|off --breakbars=12 --breakswing=2 --body=1   (wait for a structure break after the sweep)
 *          --sessionlevels=on|off --confirm=on|off   (confirm: 15-minute rejection before entry; tests only the
 *          months with cached 15min candles, for both rows)
 *   News: --news=on --newsbefore=30 --newsafter=60   (pause new signals around high-impact news; tests only the
 *          months with past news dates from `npm run news:history`, and compares with the same settings without the pause)
 *
 * It also counts any published signal whose levels break the rules (stop or target on the
 * wrong side, reward:risk below the minimum); that number should always be 0.
 * Not a profitability promise: past behaviour of simple rules says little about the future.
 */
import fs from "node:fs";
import path from "node:path";
import { coveredByConfirm, replayConfirm } from "../lib/engine/confirm";
import { evaluate } from "../lib/engine/evaluate";
import { eventsFor, type NewsEvent } from "../lib/engine/news";
import { instrument, toPips } from "../lib/engine/pips";
import { checkInvariants } from "../lib/engine/risk";
import { applyPreset, PRESETS, presetById } from "../lib/engine/presets";
import { DEFAULT_SETTINGS, SettingsSchema, type Settings, type Signal } from "../lib/engine/schema";
import { updateSignal } from "../lib/engine/tracker";
import { TF_SECONDS, type Candle, type Timeframe } from "../lib/engine/types";

const CACHE = path.join(process.cwd(), "data", "history");

// ---------- args ----------
const args = new Map(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...v] = a.slice(2).split("=");
      return [k, v.join("=")] as const;
    }),
);
const KNOWN = ["preset", "tf", "pairs", "sessions", "weekend", "atr", "buffer", "rr1", "rr2", "minrr", "spread", "expire",
  "swing",
  "pd", "pw", "asia", "eq", "swings", "reclaim", "breach", "trend", "biasfast", "biasslow", "fiblimit", "limitexp", "break", "breakbars", "breakswing", "body", "sessionlevels", "confirm", "news", "newsbefore", "newsafter"];
const unknown = [...args.keys()].filter((k) => !KNOWN.includes(k));
if (unknown.length) fail(`Unknown option: --${unknown.join(", --")}. See the top of scripts/backtest-settings.ts.`);

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}
const num = (k: string) => {
  const v = args.get(k);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`--${k} must be a number, got "${v}"`);
  return n;
};
const list = (k: string) => args.get(k)?.split(",").map((s) => s.trim()).filter(Boolean);

function buildSettings(): Settings {
  let s = structuredClone(DEFAULT_SETTINGS) as Settings;
  if (args.has("preset")) {
    const p = presetById(args.get("preset")!);
    if (!p) fail(`Unknown preset "${args.get("preset")}". Use one of: ${PRESETS.map((x) => x.id).join(", ")}.`);
    s = applyPreset(s, p);
  }
  if (args.has("tf")) s.timeframe = args.get("tf") as Settings["timeframe"];
  if (args.has("pairs")) s.pairs = list("pairs")!;
  if (args.has("sessions")) s.sessions = list("sessions") as Settings["sessions"];
  if (args.has("weekend")) s.blockWeekend = args.get("weekend") !== "off";
  const set = <T extends object>(obj: T, key: keyof T, v: number | undefined) => {
    if (v !== undefined) (obj as Record<keyof T, unknown>)[key] = v;
  };
  set(s.risk, "atrPeriod", num("atr"));
  set(s.risk, "atrBuffer", num("buffer"));
  set(s.risk, "rr1", num("rr1"));
  set(s.risk, "rr2", num("rr2"));
  set(s.risk, "minRR", num("minrr"));
  set(s.risk, "maxSpreadPctOfRisk", num("spread"));
  set(s.risk, "expiryBars", num("expire"));
  const ls = s.params["liquidity-sweep"];
  if (args.has("pd")) ls.usePd = args.get("pd") !== "off";
  if (args.has("pw")) ls.usePw = args.get("pw") !== "off";
  if (args.has("asia")) ls.useAsia = args.get("asia") !== "off";
  if (args.has("eq")) ls.useEq = args.get("eq") !== "off";
  if (args.has("swings")) ls.useSwing = args.get("swings") !== "off";
  set(ls, "reclaimBars", num("reclaim"));
  set(ls, "maxBreachAtr", num("breach"));
  set(ls, "swingStrength", num("swing"));
  if (args.has("trend")) ls.useTrendFilter = args.get("trend") !== "off";
  set(ls, "biasFast", num("biasfast"));
  set(ls, "biasSlow", num("biasslow"));
  if (args.has("fiblimit")) ls.useFibLimit = args.get("fiblimit") !== "off";
  set(ls, "limitExpiryBars", num("limitexp"));
  if (args.has("break")) ls.useStructureBreak = args.get("break") !== "off";
  set(ls, "breakBars", num("breakbars"));
  set(ls, "breakSwing", num("breakswing"));
  set(ls, "minDisplacementAtr", num("body"));
  if (args.has("sessionlevels")) ls.useSessions = args.get("sessionlevels") !== "off";
  if (args.has("confirm")) ls.useConfirm15m = args.get("confirm") !== "off";
  if (args.has("news")) s.news.pause = args.get("news") !== "off";
  set(s.news, "before", num("newsbefore"));
  set(s.news, "after", num("newsafter"));
  // Same validation as the Settings page: out-of-range values are refused, not clamped.
  const parsed = SettingsSchema.safeParse(s);
  if (!parsed.success) fail("Invalid settings:\n" + parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n"));
  if (parsed.data.risk.rr2 < parsed.data.risk.rr1) fail("--rr2 must be at least --rr1, as on the Settings page.");
  return parsed.data;
}

// ---------- data ----------
function history(pair: string, tf: Timeframe): Candle[] {
  const file = path.join(CACHE, `${pair.replace("/", "")}_${tf}.json`);
  if (!fs.existsSync(file)) fail(`No cached history for ${pair} ${tf}. Run \`npm run history -- --pairs=${pair} --tfs=${tf}\` once to download it.`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function pastNews(): NewsEvent[] {
  const file = path.join(process.cwd(), "data", "news", "events.json");
  if (!fs.existsSync(file)) fail("No past news dates. Run `npm run news:history` once to download them.");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// ---------- simulation (same loop as the live engine: track first, then evaluate) ----------
interface Trade { time: number; pair: string; r: number; net: number; /** High-impact news between the entry and the close. */ news: boolean }
interface Run { trades: Trade[]; published: number; invalid: number; /** Signals held back by the news pause. */ paused: number }

/** `quarters`: 15-minute candles by open time, for signals that wait for confirmation. */
function simulate(settings: Settings, data: Map<string, Candle[]>, quarters: Map<string, Map<number, Candle>>, from: number, to: number, news: NewsEvent[]): Run {
  const tf = settings.timeframe;
  const tfSec = TF_SECONDS[tf];
  const trades: Trade[] = [];
  let published = 0;
  let invalid = 0;
  let paused = 0;
  for (const pair of settings.pairs) {
    const candles = data.get(pair)!;
    const spread = instrument(pair).typicalSpreadPips;
    const mine = eventsFor(pair, news, 0, Infinity);
    let active: Signal[] = [];
    for (let i = 300; i < candles.length; i++) {
      const bar = candles[i];
      if (bar.time < from) continue;
      if (bar.time > to) break;
      const small: Candle[] = [];
      for (let t = bar.time; t < bar.time + tfSec; t += 900) {
        const q = quarters.get(pair)?.get(t);
        if (q) small.push(q);
      }
      active = active.flatMap((prev) => {
        const s = replayConfirm(prev, small, settings.risk.expiryBars);
        const cur = !s.active || coveredByConfirm(s, bar.time) ? s : updateSignal(s, { high: bar.high, low: bar.low, close: bar.close, time: bar.time + tfSec, start: bar.time, isBarClose: true }, settings.risk.expiryBars) ?? s;
        if (!cur.active && cur.status !== "cancelled") {
          const r = cur.result_r ?? 0;
          trades.push({ time: cur.bar_time, pair, r, net: r - spread / toPips(pair, Math.abs(cur.entry - cur.stop_loss)), news: duringNews(cur, mine) });
        }
        return cur.active ? [cur] : [];
      });
      const res = evaluate(pair, candles.slice(Math.max(0, i - 500), i + 1), settings, tf, mine);
      if (res.kind === "none" && res.reason.startsWith("rejected: news")) paused++;
      if (res.kind !== "signal") continue;
      published++;
      if (checkInvariants(res.levels)) invalid++;
      if (active.some((a) => a.direction === res.levels.direction)) continue;
      const isLimit = res.raw.order === "limit";
      // Market orders enter at the signal bar's close; limit orders wait at their published pullback level.
      const levels = isLimit ? res.levels : { ...res.levels, entry: bar.close };
      if (checkInvariants(levels)) continue;
      const closeTime = bar.time + tfSec;
      const validUntil = isLimit && res.raw.validUntilBars ? new Date((closeTime + res.raw.validUntilBars * tfSec) * 1000).toISOString() : null;
      active.push({
        id: `${i}`, pair, timeframe: tf, strategy: settings.strategy, setup: res.raw.setup, ...levels,
        confidence_score: res.confidence, confidence_reason: "", reason_source: "template", indicators: {},
        created_at: new Date(closeTime * 1000).toISOString(), bar_time: bar.time, feed: "twelvedata", order: isLimit ? "limit" : "market",
        confirm_tf: isLimit ? res.raw.confirm ?? null : null, ltf_until: null,
        valid_until: validUntil, close_at_valid_until: !isLimit, filled_at: null, setup_key: null,
        status: isLimit ? "pending" : "open", active: true, closed_at: null, result_r: null, bars_open: 0,
      });
    }
  }
  return { trades, published, invalid, paused };
}

function duringNews(s: Signal, news: NewsEvent[]): boolean {
  const start = Date.parse(s.filled_at ?? s.created_at) / 1000;
  const end = Date.parse(s.closed_at ?? s.created_at) / 1000;
  return news.some((e) => e.time >= start && e.time <= end);
}

// ---------- report ----------
const round = (x: number) => Math.round(x * 100) / 100;
const avg = (xs: number[]) => (xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const pct = (x: number | null) => (x == null ? "-" : `${Math.round(x * 100)}%`);

function summary(run: Run, split: number) {
  const t = [...run.trades].sort((a, b) => a.time - b.time);
  let eq = 0, peak = 0, maxDD = 0;
  for (const x of t) {
    eq += x.net;
    peak = Math.max(peak, eq);
    maxDD = Math.max(maxDD, peak - eq);
  }
  const gains = t.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const losses = -t.filter((x) => x.net < 0).reduce((a, x) => a + x.net, 0);
  return {
    trades: t.length,
    win: t.length ? t.filter((x) => x.r > 0).length / t.length : null,
    net: avg(t.map((x) => x.net)),
    total: round(eq),
    maxDD: round(maxDD),
    pf: losses > 0 ? round(gains / losses) : null,
    h1: avg(t.filter((x) => x.time < split).map((x) => x.net)),
    h2: avg(t.filter((x) => x.time >= split).map((x) => x.net)),
  };
}

function changes(s: Settings): string[] {
  const shared = s.timeframe === "1day" ? /^(strategy|timeframe|pairs|sessions|blockWeekend):/ : /^(strategy|timeframe|pairs):/;
  const out: string[] = [];
  const walk = (a: unknown, b: unknown, p: string) => {
    if (a && typeof a === "object" && !Array.isArray(a)) {
      for (const k of Object.keys(a as object)) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)?.[k], p ? `${p}.${k}` : k);
    } else if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${p}: ${JSON.stringify(b)} -> ${JSON.stringify(a)}`);
  };
  walk(s, DEFAULT_SETTINGS, "");
  // Settings shared by both rows are not "changes".
  return out.filter((c) => !shared.test(c) && (!c.startsWith("params.") || c.startsWith(`params.${s.strategy}.`)));
}

function main() {
  const mine = buildSettings();
  // The defaults, on the same strategy, timeframe and pairs, so only the parameters differ. Daily
  // candles close at 00:00 UTC, outside the default London/New York hours, so for 1day the
  // defaults also take your hours and weekend rule (otherwise they could never trade).
  // With the news pause on, the question is what the pause changes: compare with it switched off.
  const pausing = mine.news.pause;
  const base: Settings = pausing ? { ...mine, news: { ...mine.news, pause: false } } : {
    ...structuredClone(DEFAULT_SETTINGS),
    strategy: mine.strategy,
    timeframe: mine.timeframe,
    pairs: mine.pairs,
    ...(mine.timeframe === "1day" ? { sessions: mine.sessions, blockWeekend: mine.blockWeekend } : {}),
  };
  const data = new Map(mine.pairs.map((p) => [p, history(p, mine.timeframe)] as const));
  const spans = [...data.values()].filter((c) => c.length > 300);
  if (!spans.length) fail("Not enough cached history (need more than 300 bars per pair).");
  const ls = mine.params["liquidity-sweep"];
  const confirms = mine.strategy === "liquidity-sweep" && ls.useFibLimit && ls.useConfirm15m && (mine.timeframe === "1h" || mine.timeframe === "30min");
  const quarters = new Map(confirms ? mine.pairs.map((p) => [p, new Map(history(p, "15min").map((c) => [c.time, c]))] as const) : []);
  // With confirmation, only the months that have 15-minute candles for every pair can be tested.
  const from = Math.max(Math.min(...spans.map((c) => c[300].time)), ...[...quarters.values()].map((q) => q.keys().next().value ?? Infinity));
  const news = pausing ? pastNews() : [];
  const to = Math.min(Math.max(...spans.map((c) => c.at(-1)!.time)), news.at(-1)?.time ?? Infinity);
  const split = Math.floor((from + to) / 2);
  const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

  console.log(`Settings backtest: ${mine.strategy} on ${mine.timeframe}, ${mine.pairs.join(", ")}`);
  console.log(`Real history ${day(from)} to ${day(to)}; halves split at ${day(split)}.`);
  const diff = changes(mine);
  console.log(diff.length ? `Your changes from the default parameters:\n  ${diff.join("\n  ")}` : "No changes from the default parameters.");

  const runs = [
    [pausing ? "Without pause" : "Defaults", simulate(base, data, quarters, from, to, news)],
    [pausing ? "With pause" : "Your settings", simulate(mine, data, quarters, from, to, news)],
  ] as const;
  console.log("\n               trades  win  avg R/trade  total R  max drawdown  profit factor  1st half  2nd half  bad signals");
  for (const [label, run] of runs) {
    const s = summary(run, split);
    const f = (x: unknown, w: number) => String(x ?? "-").padStart(w);
    console.log(`${label.padEnd(14)} ${f(s.trades, 6)} ${pct(s.win).padStart(4)} ${f(s.net, 12)} ${f(s.total, 8)} ${f(s.maxDD, 13)} ${f(s.pf, 14)} ${f(s.h1, 9)} ${f(s.h2, 9)} ${f(`${run.invalid}/${run.published}`, 12)}`);
  }
  if (pausing) {
    const withPause = runs[1][1];
    console.log(`\nHeld back by the pause: ${withPause.paused} signals (${mine.news.before} min before to ${mine.news.after} min after high-impact news).`);
    // Only the count: their average result would mislead, because winners stay open longer and so meet more news.
    console.log(`The pause only holds back new signals: with it on, ${withPause.trades.filter((t) => t.news).length} of ${withPause.trades.length} trades were still open during high-impact news.`);
  }
  console.log("\nPer pair, average R per trade:");
  for (const pair of mine.pairs) {
    const [d, m] = runs.map(([, run]) => avg(run.trades.filter((t) => t.pair === pair).map((t) => t.net)));
    console.log(`  ${pair.padEnd(8)} ${pausing ? "without" : "defaults"} ${String(d ?? "-").padStart(6)}   ${pausing ? "with" : "yours"} ${String(m ?? "-").padStart(6)}`);
  }
  console.log(
    `\nR = multiples of the risk per trade, after an estimated spread (${mine.pairs.map((p) => `${p} ${instrument(p).typicalSpreadPips}p`).join(", ")}).` +
      "\nMarket entries at the signal bar's close; limit orders wait at their published level. Half closes at TP1, the rest runs to TP2 or back to entry. Signals still open at the end are left out. Slippage and commission are not included." +
      (pausing ? "\nStops can fill at worse prices right after news, which this test does not show." : "") +
      "\nA result that holds in only one half, or that comes from trying many settings on the same data, is likely to be luck." +
      "\nFor analysis and education only; not financial advice.",
  );
}

main();
