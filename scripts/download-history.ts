/**
 * Download real Twelve Data history into data/history/ for `npm run backtest:settings`.
 * Files already there are kept, so running it again costs no credits.
 *
 *   npm run history                                # default pairs and timeframes
 *   npm run history -- --pairs=EUR/USD --tfs=1h,4h
 *   npm run history -- --refresh                   # download again and replace the files
 *
 * Needs TWELVEDATA_API_KEY in .env.local. A full download costs about 160 credits.
 */
import fs from "node:fs";
import path from "node:path";
import { TF_SECONDS, type Candle, type Timeframe } from "../lib/engine/types";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const refresh = process.argv.includes("--refresh");
const PAIRS = (arg("pairs") ?? "EUR/USD,GBP/USD,USD/JPY,XAU/USD").split(",");
const TFS = (arg("tfs") ?? "15min,1h,4h").split(",") as Timeframe[];
/** 5000-bar pages to fetch per timeframe (1 credit each): about six years of each. */
const PAGES: Partial<Record<Timeframe, number>> = { "15min": 30, "1h": 8, "4h": 2 };

const ROOT = process.cwd();
const CACHE = path.join(ROOT, "data", "history");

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

async function main() {
  let key: string | null = null;
  try {
    key = apiKey();
  } catch {
    /* fine if everything is cached */
  }
  for (const tf of TFS) {
    for (const pair of PAIRS) {
      const c = await history(key, pair, tf);
      console.log(`${pair} ${tf}: ${c.length} candles${c.length ? `, ${fmt(c[0].time).slice(0, 10)} to ${fmt(c.at(-1)!.time).slice(0, 10)}` : ""}`);
    }
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
