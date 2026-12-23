/**
 * How far price really moved after big US news, on the cached 15-minute candles. These are the
 * numbers in the guide on the News page (lib/engine/newsGuide.ts): re-run and update them together.
 * Costs no credits. Needs `npm run history` and `npm run news:history` once.
 *
 *   npm run news:study
 *
 * Each release is compared with ordinary weekdays at the same New York time, when the pair had no
 * high-impact news from 15 minutes before to 2 hours after. Medians, so one huge day doesn't decide.
 */
import fs from "node:fs";
import path from "node:path";
import { eventsFor, reaction, type NewsEvent } from "../lib/engine/news";
import { toPips } from "../lib/engine/pips";
import type { Candle } from "../lib/engine/types";

const read = <T,>(...p: string[]): T => {
  const file = path.join(process.cwd(), "data", ...p);
  if (!fs.existsSync(file)) {
    console.error(`${path.relative(process.cwd(), file)} is missing. Run \`npm run ${p[0] === "news" ? "news:history" : "history"}\` once.`);
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
};

const PAIRS = ["EUR/USD", "GBP/USD", "USD/JPY", "XAU/USD"];
const RELEASES = [
  { name: "US jobs report", title: "Non-Farm Employment Change" },
  { name: "US inflation (CPI)", title: "Core CPI m/m" },
  { name: "Fed decision", title: "FOMC Statement" },
];
const Q = 900;
const NY = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit" });
const clock = (t: number) => NY.format(new Date(t * 1000)); // e.g. "Fri 08:30"
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? NaN;

const events = read<NewsEvent[]>("news", "events.json");
const lastNews = events.at(-1)!.time;
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

for (const pair of PAIRS) {
  const bars = read<Candle[]>("history", `${pair.replace("/", "")}_15min.json`).filter((b) => b.time <= lastNews);
  const at = new Map(bars.map((b, i) => [b.time, i]));
  const range = (times: number[], k: number) =>
    median(times.flatMap((t) => { const i = at.get(t + k * Q); return i === undefined ? [] : [toPips(pair, bars[i].high - bars[i].low)]; }));
  const byClock = new Map<string, number[]>();
  for (const b of bars) {
    const c = clock(b.time).slice(-5);
    if (c === "08:30" || c === "14:00") byClock.set(c, [...(byClock.get(c) ?? []), b.time]);
  }
  console.log(`\n${pair}, ${day(bars[0].time)} to ${day(bars.at(-1)!.time)}`);
  for (const r of RELEASES) {
    const times = events.filter((e) => e.currency === "USD" && e.title === r.title && at.has(e.time)).map((e) => e.time);
    const quiet = (byClock.get(clock(times[0]).slice(-5)) ?? []).filter((t) => !/^(Sat|Sun)/.test(clock(t)) && !eventsFor(pair, events, t - Q, t + 8 * Q).length);
    let kept = 0, n = 0;
    for (const t of times) {
      const first = reaction(pair, bars.slice(at.get(t)!, at.get(t)! + 4), t);
      const later = at.get(t + 16 * Q);
      if (!first?.move15 || later === undefined) continue;
      const after = bars[later].close - bars[at.get(t)!].close;
      if (!after) continue;
      n++;
      if (Math.sign(after) === Math.sign(first.move15)) kept++;
    }
    const size = (k: number) => { const x = range(times, k) / range(quiet, k); return Number.isFinite(x) ? `${x.toFixed(1)}x` : "closed"; };
    const ratios = [-2, -1, 0, 1, 2, 3, 4, 6, 8, 12].map((k) => `${k * 15}m ${size(k)}`);
    console.log(`  ${r.name}: ${times.length} releases, ${quiet.length} ordinary days`);
    console.log(`    first 15 min, high to low: ${range(times, 0).toFixed(0)} pips, ordinary ${range(quiet, 0).toFixed(0)}`);
    console.log(`    size against ordinary by start of the 15-min candle: ${ratios.join(", ")}`);
    console.log(`    still going the first way 4 hours later: ${kept} of ${n}`);
  }
}
