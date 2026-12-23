import { z } from "zod";
import { instrument, toPips } from "./pips";
import type { NewsSettings } from "./schema";
import type { Candle } from "./types";

/**
 * Scheduled economic news (pure: no network). News says when price is likely to jump, not which
 * way, so it is only ever a warning or a reason to hold back a new signal, never a direction.
 */

export const IMPACTS = ["high", "medium", "low", "holiday"] as const;
export type Impact = (typeof IMPACTS)[number];

export const NewsEventSchema = z.object({
  /** Release time, unix sec. */
  time: z.number().int(),
  currency: z.string(),
  title: z.string(),
  impact: z.enum(IMPACTS),
  /** As published, e.g. "0.3%" or "215K". Empty when there is none. */
  forecast: z.string(),
  previous: z.string(),
  /** The result, once it is published. Not in the calendar feed: see newsResults.ts. */
  actual: z.string().optional(),
  /** From the yearly schedule (newsDates.ts), not from this week's feed. */
  planned: z.boolean().optional(),
});
export type NewsEvent = z.infer<typeof NewsEventSchema>;

const FeedRow = z.object({
  title: z.string().min(1),
  country: z.string().min(1),
  date: z.string(),
  impact: z.string(),
  forecast: z.string().nullish(),
  previous: z.string().nullish(),
});

const FEED_IMPACT: Record<string, Impact> = { High: "high", Medium: "medium", Low: "low", Holiday: "holiday" };

/** Read the weekly calendar file. Rows that can't be read are skipped; a file with none is an error. */
export function parseCalendar(raw: unknown): NewsEvent[] {
  if (!Array.isArray(raw)) throw new Error("The calendar is not a list of events.");
  const events = raw.flatMap((row): NewsEvent[] => {
    const r = FeedRow.safeParse(row);
    if (!r.success) return [];
    const impact = FEED_IMPACT[r.data.impact];
    // Times carry their own UTC offset ("…T08:30:00-05:00"), so daylight saving is already applied.
    const ms = /(Z|[+-]\d\d:?\d\d)$/.test(r.data.date) ? Date.parse(r.data.date) : NaN;
    if (!impact || !Number.isFinite(ms)) return [];
    return [{ time: Math.floor(ms / 1000), currency: r.data.country, title: r.data.title, impact, forecast: r.data.forecast ?? "", previous: r.data.previous ?? "" }];
  });
  if (!events.length) throw new Error("The calendar has no readable events.");
  return events.sort((a, b) => a.time - b.time);
}

/** Past events, results and price reactions are kept this long, enough for last month in the calendar. */
export const KEEP_SECONDS = 62 * 86400;

/**
 * The feed covers one week and events in it can move or be dropped, so a new file replaces
 * everything from its first event on. Older events are kept for a while.
 */
export function mergeCalendar(old: NewsEvent[], fresh: NewsEvent[], now: number): NewsEvent[] {
  if (!fresh.length) return old;
  const start = Math.min(...fresh.map((e) => e.time));
  return [...old.filter((e) => e.time < start && e.time > now - KEEP_SECONDS), ...fresh].sort((a, b) => a.time - b.time);
}

const NY_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", hourCycle: "h23" });

/** End of the week a calendar file covers: Sunday 00:00 in New York after its first event. */
export function calendarEnd(fresh: NewsEvent[]): number {
  let t = Math.ceil(Math.min(...fresh.map((e) => e.time)) / 3600) * 3600;
  if (!Number.isFinite(t)) return 0;
  for (let i = 0; i < 24 * 8; i++, t += 3600) {
    const p = NY_DAY.formatToParts(new Date(t * 1000));
    if (p.find((x) => x.type === "weekday")?.value === "Sun" && p.find((x) => x.type === "hour")?.value === "00" && i > 0) return t;
  }
  return t;
}

/** Events that can move this pair, from `from` to `to` (both included). */
export function eventsFor(pair: string, events: NewsEvent[], from: number, to: number, impacts: readonly Impact[] = ["high"]): NewsEvent[] {
  const currencies = instrument(pair).newsCurrencies;
  return events.filter((e) => e.time >= from && e.time <= to && impacts.includes(e.impact) && currencies.includes(e.currency));
}

/** The high-impact event whose pause window covers this candle close, or null. */
export function pausedBy(pair: string, closeTime: number, events: NewsEvent[], s: NewsSettings): NewsEvent | null {
  if (!s.pause) return null;
  // Paused from `before` minutes ahead of the event until `after` minutes behind it.
  return eventsFor(pair, events, closeTime - s.after * 60, closeTime + s.before * 60)[0] ?? null;
}

// ---------- Price reaction ----------

const QUARTER = 900;
/** Wait for the first hour's candles to close, plus a little for the provider. */
const REACTION_WAIT = 3600 + QUARTER;
const REACTION_MAX_AGE = 86400;

/** What price did after a release, in pips. Signed values are up (+) or down (-). */
export interface Reaction {
  /** High to low of the first 15 minutes. */
  range15: number;
  move15: number;
  move60: number;
}
/** By `reactionKey`. null = no candles then (market closed), so it isn't asked for again. */
export type Reactions = Record<string, Reaction | null>;

export const reactionKey = (pair: string, time: number) => `${pair}|${time}`;
const quarterOf = (time: number) => Math.floor(time / QUARTER) * QUARTER;

/** From 15-minute candles, starting with the one the release falls in. Null if any of the first hour is missing. */
export function reaction(pair: string, bars: Candle[], time: number): Reaction | null {
  const start = quarterOf(time);
  const hour = [0, 1, 2, 3].map((i) => bars.find((b) => b.time === start + i * QUARTER));
  const [first, , , last] = hour;
  if (!first || !last || hour.some((b) => !b)) return null;
  const pips = (d: number) => Math.round(toPips(pair, d) * 10) / 10;
  return { range15: pips(first.high - first.low), move15: pips(first.close - first.open), move60: pips(last.close - first.open) };
}

/** Pairs with a finished high-impact event that has no reaction yet, oldest event first. */
export function reactionJobs(pairs: string[], events: NewsEvent[], done: Reactions, now: number): { pair: string; times: number[]; since: number }[] {
  return pairs
    .flatMap((pair) => {
      const times = [...new Set(eventsFor(pair, events, now - REACTION_MAX_AGE, now - REACTION_WAIT).map((e) => e.time))].filter((t) => !(reactionKey(pair, t) in done));
      return times.length ? [{ pair, times, since: quarterOf(times[0]) }] : [];
    })
    .sort((a, b) => a.since - b.since);
}

/** Drop reactions of events that are no longer kept. */
export const pruneReactions = (r: Reactions, now: number): Reactions =>
  Object.fromEntries(Object.entries(r).filter(([k]) => Number(k.split("|")[1]) > now - KEEP_SECONDS));

// ---------- Headlines ----------

export interface Headline {
  source: string;
  title: string;
  link: string;
  /** Unix sec. */
  time: number;
}

const ENTITY: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", amp: "&" };
/** One pass, so an escaped entity such as "&amp;lt;" is not decoded twice. */
const decode = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
    if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    return ENTITY[name.toLowerCase()] ?? all;
  });

function tag(item: string, name: string): string {
  const m = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  const cdata = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cdata ? cdata[1] : decode(m[1])).replace(/\s+/g, " ").trim();
}

/** Titles and links from an RSS file. Only https links on the publisher's own site (`host`) are kept. */
export function parseRss(xml: string, source: string, host: string): Headline[] {
  return [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].flatMap(([, item]) => {
    const title = tag(item, "title");
    const time = Math.floor(Date.parse(tag(item, "pubDate")) / 1000);
    let url: URL;
    try {
      url = new URL(tag(item, "link"));
    } catch {
      return [];
    }
    const ownSite = url.protocol === "https:" && (url.hostname === host || url.hostname.endsWith(`.${host}`));
    return title && ownSite && Number.isFinite(time) ? [{ source, title: title.slice(0, 300), link: url.href, time }] : [];
  });
}

// ---------- Warning on a signal ----------

const RECENT = 3600;
const LOOK_AHEAD = 86400;

/**
 * High-impact news close to an active signal: out within the last hour, or due before a waiting
 * order expires (for a running trade, within a day). Null for finished signals, and for demo
 * signals, whose clock is simulated.
 */
export function newsNear(
  s: { pair: string; active: boolean; status: string; feed: string; valid_until: string | null },
  events: NewsEvent[],
  now: number,
): { event: NewsEvent; more: number } | null {
  if (!s.active || s.feed === "demo") return null;
  const until = s.status === "pending" && s.valid_until ? Date.parse(s.valid_until) / 1000 : now + LOOK_AHEAD;
  const near = eventsFor(s.pair, events, now - RECENT, until);
  const event = near.find((e) => e.time >= now) ?? near.at(-1);
  if (!event) return null;
  // Releases at the same moment are one event to a trader.
  const others = new Set(near.filter((e) => e.time > event.time).map((e) => e.time)).size;
  return { event, more: others };
}
