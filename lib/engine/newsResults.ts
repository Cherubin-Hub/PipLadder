import type { NewsEvent } from "./news";

/**
 * Actual results of news events (pure: no network). The calendar feed has none, so they are worked
 * out from official statistics: US figures from FRED, UK ones from the ONS and the Bank of England.
 * A result is only given for the exact period the event is about. If that period isn't published
 * yet there is no result, never the older number.
 */

export type Provider = "fred" | "ons" | "boe";
/** One published figure. `date` is the first day of the month or quarter, or the day or week end itself. */
export interface Point { date: string; value: number }

interface Source {
  provider: Provider;
  id: string;
  /** Which period the event reports on. `month45`: job openings, about six weeks old when published. */
  period: "month" | "month45" | "quarter" | "week" | "after";
  /** level: the figure itself. change: difference from the month before. pct: % change from `back` months before. */
  calc: "level" | "change" | "pct";
  back?: number;
  show: (v: number) => string;
  /** Hours to wait. A revised GDP has the same period as the first one, so the old number is still there at the release. */
  waitHours?: number;
}

const fixed = (v: number, d: number) => (Math.abs(v) < 0.5 / 10 ** d ? 0 : v).toFixed(d);
const pct1 = (v: number) => `${fixed(v, 1)}%`;
const pct2 = (v: number) => `${fixed(v, 2)}%`;
const thousands = (v: number) => `${fixed(v, 0)}K`;

const fredPct = (id: string, back = 1): Source => ({ provider: "fred", id, period: "month", calc: "pct", back, show: pct1 });
const gdp: Source = { provider: "fred", id: "A191RL1Q225SBEA", period: "quarter", calc: "level", show: pct1 };

/** By currency and the calendar's own event name. */
const SOURCES: Record<string, Source> = {
  "USD|Non-Farm Employment Change": { provider: "fred", id: "PAYEMS", period: "month", calc: "change", show: thousands },
  "USD|Unemployment Rate": { provider: "fred", id: "UNRATE", period: "month", calc: "level", show: pct1 },
  "USD|Average Hourly Earnings m/m": fredPct("CES0500000003"),
  "USD|CPI m/m": fredPct("CPIAUCSL"),
  "USD|Core CPI m/m": fredPct("CPILFESL"),
  "USD|CPI y/y": fredPct("CPIAUCNS", 12),
  "USD|Core CPI y/y": fredPct("CPILFENS", 12),
  "USD|PPI m/m": fredPct("PPIFIS"),
  "USD|Core PPI m/m": fredPct("PPIFES"),
  "USD|PCE Price Index m/m": fredPct("PCEPI"),
  "USD|Core PCE Price Index m/m": fredPct("PCEPILFE"),
  "USD|Personal Income m/m": fredPct("PI"),
  "USD|Personal Spending m/m": fredPct("PCE"),
  "USD|Retail Sales m/m": fredPct("RSAFS"),
  "USD|Core Retail Sales m/m": fredPct("RSFSXMV"),
  "USD|Durable Goods Orders m/m": fredPct("DGORDER"),
  "USD|Core Durable Goods Orders m/m": fredPct("ADXTNO"),
  "USD|Industrial Production m/m": fredPct("INDPRO"),
  "USD|JOLTS Job Openings": { provider: "fred", id: "JTSJOL", period: "month45", calc: "level", show: (v) => `${fixed(v / 1000, 2)}M` },
  "USD|Unemployment Claims": { provider: "fred", id: "ICSA", period: "week", calc: "level", show: (v) => thousands(v / 1000) },
  "USD|Advance GDP q/q": gdp,
  "USD|Prelim GDP q/q": { ...gdp, waitHours: 6 },
  "USD|Final GDP q/q": { ...gdp, waitHours: 6 },
  // A new rate shows from the day after the decision, so that is the first day that proves it.
  "USD|Federal Funds Rate": { provider: "fred", id: "DFEDTARU", period: "after", calc: "level", show: pct2 },
  "GBP|Official Bank Rate": { provider: "boe", id: "IUDBEDR", period: "after", calc: "level", show: pct2 },
  "GBP|CPI y/y": { provider: "ons", id: "d7g7", period: "month", calc: "level", show: pct1 },
  "GBP|Core CPI y/y": { provider: "ons", id: "dko8", period: "month", calc: "level", show: pct1 },
};

export const resultSource = (e: Pick<NewsEvent, "currency" | "title">): Source | null => SOURCES[`${e.currency}|${e.title}`] ?? null;
export const resultKey = (e: Pick<NewsEvent, "currency" | "title" | "time">) => `${e.currency}|${e.title}|${e.time}`;

const DAY = 86400;
const ZONE: Record<string, string> = { USD: "America/New_York", GBP: "Europe/London" };
const FMT = new Map<string, Intl.DateTimeFormat>();
/** Calendar date of the release where it is published, as "2026-12-23". */
function localDate(e: Pick<NewsEvent, "currency" | "time">): string {
  const zone = ZONE[e.currency] ?? "UTC";
  let f = FMT.get(zone);
  if (!f) FMT.set(zone, (f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" })));
  return f.format(new Date(e.time * 1000));
}
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addMonths = (date: string, n: number) => {
  const [y, m] = date.split("-").map(Number);
  return iso(Date.UTC(y, m - 1 + n, 1));
};

/** First day of the period (or the week's Saturday) this event reports on. Null for "after", which has none. */
export function resultPeriod(e: Pick<NewsEvent, "currency" | "title" | "time">): string | null {
  const s = resultSource(e);
  if (!s || s.period === "after") return null;
  const date = localDate(e);
  const ms = Date.parse(date);
  if (s.period === "month") return addMonths(date, -1);
  if (s.period === "month45") return addMonths(iso(ms - 45 * DAY * 1000), 0);
  if (s.period === "week") return iso(ms - (new Date(ms).getUTCDay() + 1) * DAY * 1000); // the last Saturday before the release
  const [y, m] = date.split("-").map(Number);
  return iso(Date.UTC(y, Math.floor((m - 1) / 3) * 3 - 3, 1));
}

/** The figure for one period, worked out and written the way the calendar writes it. */
export function figure(s: Source, points: Point[], period: string): string | null {
  const at = (date: string) => points.find((p) => p.date === date)?.value;
  const v = at(period);
  if (v === undefined) return null;
  if (s.calc === "level") return s.show(v);
  const before = at(addMonths(period, -(s.back ?? 1)));
  if (before === undefined) return null;
  if (s.calc === "change") return s.show(v - before);
  return before === 0 ? null : s.show((v / before - 1) * 100);
}

/** The actual result of an event, or null while it isn't published. */
export function resultOf(e: Pick<NewsEvent, "currency" | "title" | "time">, points: Point[]): string | null {
  const s = resultSource(e);
  if (!s) return null;
  const period = resultPeriod(e);
  if (period) return figure(s, points, period);
  const day = localDate(e);
  const first = points.filter((p) => p.date > day).sort((a, b) => a.date.localeCompare(b.date))[0];
  return first ? s.show(first.value) : null;
}

/** Stop looking for a result after this long. */
const GIVE_UP = 5 * DAY;
/** How soon to ask again for a missing result: often right after a release, then less and less. */
const retryAfter = (age: number) => (age < 2 * 3600 ? 240 : age < DAY ? 1800 : 6 * 3600);

export interface ResultJob { provider: Provider; id: string; events: NewsEvent[] }

/** Series to ask for now, newest release first. `tried`: when each series was last asked for (unix sec). */
export function resultJobs(events: NewsEvent[], done: Record<string, string>, tried: Record<string, number>, now: number): ResultJob[] {
  const jobs = new Map<string, ResultJob>();
  for (const e of [...events].sort((a, b) => b.time - a.time)) {
    const s = resultSource(e);
    if (!s || done[resultKey(e)] !== undefined) continue;
    const age = now - e.time - (s.waitHours ?? 0) * 3600;
    if (age < 60 || age > GIVE_UP) continue;
    const last = tried[s.id];
    // Asked before this release came out: that answer can't have held it.
    if (last !== undefined && last > now - age && now - last < retryAfter(age)) continue;
    const job = jobs.get(s.id) ?? { provider: s.provider, id: s.id, events: [] };
    job.events.push(e);
    jobs.set(s.id, job);
  }
  return [...jobs.values()];
}

/** True while a result that came out in the last two hours is still missing, so the page should look again soon. */
export const resultsDue = (events: NewsEvent[], done: Record<string, string>, now: number): boolean =>
  events.some((e) => {
    const s = resultSource(e);
    return !!s && s.period !== "after" && !s.waitHours && e.time <= now && now - e.time < 2 * 3600 && done[resultKey(e)] === undefined;
  });

// ---------- Reading what the sources send ----------

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const point = (date: string, raw: unknown): Point[] => {
  const value = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  return /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(value) ? [{ date, value }] : [];
};

/** Rows without a number (holidays, months never published) are skipped. An answer with none is an error. */
export function parseSeries(provider: Provider, text: string): Point[] {
  let points: Point[];
  if (provider === "ons") {
    const months = (JSON.parse(text) as { months?: { date?: string; value?: string }[] }).months ?? [];
    points = months.flatMap((m) => {
      const [y, name] = (m.date ?? "").split(" ");
      const i = MONTHS.indexOf(name);
      return i < 0 ? [] : point(`${y}-${String(i + 1).padStart(2, "0")}-01`, m.value);
    });
  } else {
    points = text.trim().split(/\r?\n/).slice(1).flatMap((line) => {
      const [date = "", value] = line.split(",");
      if (provider === "fred") return point(date, value);
      const [d, name = "", y] = date.trim().split(" "); // "16 Dec 2026"
      return point(`${y}-${String(MONTHS.indexOf(name.toUpperCase()) + 1).padStart(2, "0")}-${d.padStart(2, "0")}`, value);
    });
  }
  if (!points.length) throw new Error("no figures in the answer");
  return points;
}

// ---------- Compared with the forecast ----------

const number = (s: string) => {
  const m = s.trim().match(/^(-?\d+(?:\.\d+)?)([%KMBT]?)$/);
  return m ? { value: Number(m[1]), unit: m[2] } : null;
};

/** How the result compares with the forecast. Null if either is missing or they can't be compared. */
export function surprise(e: Pick<NewsEvent, "actual" | "forecast">): "higher" | "lower" | "same" | null {
  const a = number(e.actual ?? "");
  const f = number(e.forecast);
  if (!a || !f || a.unit !== f.unit) return null;
  return a.value > f.value ? "higher" : a.value < f.value ? "lower" : "same";
}
