/**
 * Download past economic news dates for `npm run news:study` and
 * `npm run backtest:settings -- --news=on`. One public file (68 MB, no key, no Twelve Data
 * credits), checked against its published SHA-256. Only a small extract is kept, in data/news/:
 * high and medium impact events from Oct 2020 (where the price history starts) to April 2025
 * (where the file ends). It comes from Forex Factory, so keep it local: data/news/ is git-ignored.
 *
 *   npm run news:history
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Impact, NewsEvent } from "../lib/engine/news";
import { trustSystemCertificates } from "../lib/server/system-ca";

const URL_CSV = "https://huggingface.co/datasets/Ehsanrs2/Forex_Factory_Calendar/resolve/main/forex_factory_cache.csv";
const SHA256 = "f4e92bca4168cfe6e4598d3d2a69ac933dfd6c7c94550e056498a418e3efaf5e";
const FROM = Date.UTC(2020, 9, 1) / 1000;
const OUT = path.join(process.cwd(), "data", "news", "events.json");
const IMPACT: Record<string, Impact> = { "High Impact Expected": "high", "Medium Impact Expected": "medium" };

/** CSV rows, with quoted fields that may hold commas, line breaks and doubled quotes. */
function* rows(text: string): Generator<string[]> {
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field.replace(/\r$/, ""));
      yield row;
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) yield [...row, field];
}

// ---------- release times ----------
// The file has two faults, both found by checking known releases (US jobs reports are at 08:30
// in New York). 1) When several releases share a time, only one keeps it; the others are stored
// as 00:00:00, meaning "not known". 2) It is written in Tehran time, and still adds summer time
// from 2023 on, after Iran dropped it, so those rows are an hour early.

/** Statistics offices and central banks publish at a fixed local time, so times are compared there. */
const ZONE: Record<string, string> = {
  USD: "America/New_York", CAD: "America/Toronto", GBP: "Europe/London", EUR: "Europe/Berlin", CHF: "Europe/Zurich",
  JPY: "Asia/Tokyo", AUD: "Australia/Sydney", NZD: "Pacific/Auckland", CNY: "Asia/Shanghai",
};
const FMT = new Map<string, Intl.DateTimeFormat>();
/** Wall clock in a time zone, as if it were UTC (unix sec). */
function wall(time: number, zone: string): number {
  let f = FMT.get(zone);
  if (!f) FMT.set(zone, (f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })));
  const p = Object.fromEntries(f.formatToParts(new Date(time * 1000)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 1000;
}
const DAY = 86400;

interface Row extends NewsEvent { date: string; known: boolean }

function readTime(text: string): { time: number; date: string; known: boolean } | null {
  const m = text.match(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)([+-]\d\d:\d\d)$/);
  if (!m || m[2] === "23:59:59") return null; // all-day events have no release time
  const offset = Number(m[1].slice(0, 4)) >= 2023 ? "+03:30" : m[3];
  return { time: Date.parse(`${m[1]}T${m[2]}${offset}`) / 1000, date: m[1], known: m[2] !== "00:00:00" };
}

/**
 * The time for a row that lost it: the local time of the five nearest dated releases of the same
 * report, if at least four agree. Null when they don't (speeches, for example).
 */
function recover(row: Row, known: Row[]): number | null {
  const zone = ZONE[row.currency];
  if (!zone) return null;
  const near = known.filter((k) => k !== row).sort((a, b) => Math.abs(a.time - row.time) - Math.abs(b.time - row.time)).slice(0, 5);
  const votes = new Map<number, number>();
  for (const k of near) {
    const clock = wall(k.time, zone) % DAY;
    votes.set(clock, (votes.get(clock) ?? 0) + 1);
  }
  const [clock, n] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  if (n < 4) return null;
  // The row's date is the Tehran one, which can differ from the local date by a day.
  const noon = Date.parse(`${row.date}T12:00:00Z`) / 1000;
  for (const shift of [0, -1, 1]) {
    const want = Math.floor(noon / DAY) * DAY + shift * DAY + clock;
    let t = want - (wall(want, zone) - want);
    t += want - wall(t, zone); // once more, for days when the clocks change
    if (new Date((t + 3.5 * 3600) * 1000).toISOString().slice(0, 10) === row.date) return t;
  }
  return null;
}

async function main() {
  trustSystemCertificates();
  console.log("Downloading 68 MB from huggingface.co…");
  const res = await fetch(URL_CSV);
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}).`);
  const file = Buffer.from(await res.arrayBuffer());
  const hash = createHash("sha256").update(file).digest("hex");
  if (hash !== SHA256) throw new Error(`The file is not the expected one (SHA-256 ${hash}). Nothing was saved.`);

  const it = rows(file.toString("utf8"));
  const head = it.next().value as string[];
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`Column ${name} is missing.`);
    return i;
  };
  const [T, C, I, E, F, P] = ["DateTime", "Currency", "Impact", "Event", "Forecast", "Previous"].map(col);
  const all: Row[] = [];
  for (const r of it) {
    const impact = IMPACT[r[I]];
    const t = readTime(r[T] ?? "");
    if (t && impact) all.push({ ...t, currency: r[C], title: r[E], impact, forecast: r[F] ?? "", previous: r[P] ?? "" });
  }
  const known = new Map<string, Row[]>();
  const key = (r: Row) => `${r.currency}|${r.title}`;
  for (const r of all) if (r.known) known.set(key(r), [...(known.get(key(r)) ?? []), r]);

  const events: NewsEvent[] = [];
  const high = { known: 0, recovered: 0, dropped: 0 };
  const check = { right: 0, wrong: 0, none: 0 };
  for (const r of all) {
    if (r.time < FROM) continue;
    const guess = recover(r, known.get(key(r)) ?? []);
    if (r.impact === "high") {
      high[r.known ? "known" : guess === null ? "dropped" : "recovered"]++;
      // How good is the recovery? Try it on rows whose time we do know.
      if (r.known) check[guess === null ? "none" : guess === r.time ? "right" : "wrong"]++;
    }
    const time = r.known ? r.time : guess;
    if (time !== null) events.push({ time, currency: r.currency, title: r.title, impact: r.impact, forecast: r.forecast, previous: r.previous });
  }
  events.sort((a, b) => a.time - b.time);
  if (!events.length) throw new Error("No events found in the file.");
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(events));
  const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
  console.log(`Kept ${events.length} events, ${day(events[0].time)} to ${day(events.at(-1)!.time)}, in ${path.relative(process.cwd(), OUT)}.`);
  console.log(`High impact: ${high.known} with a time in the file, ${high.recovered} recovered from the report's usual time, ${high.dropped} left out (no usual time).`);
  console.log(`Recovery checked on high-impact rows with a known time: ${check.right} right, ${check.wrong} wrong, ${check.none} not guessed.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
