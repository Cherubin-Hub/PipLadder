import "server-only";
import {
  calendarEnd, mergeCalendar, NewsEventSchema, parseCalendar, parseRss, pruneReactions, reaction, reactionJobs, reactionKey,
  type Headline, type NewsEvent, type Reactions,
} from "../engine/news";
import type { Settings } from "../engine/schema";
import { isWeekend } from "../engine/sessions";
import type { Feed } from "../market/feed";
import { store } from "./db";

/**
 * The news calendar and central bank headlines, fetched on the server and kept in the `state`
 * table. Everything here fails softly: a missing or old calendar never stops a scan or a signal.
 */

const CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const HEADLINES = [
  { source: "Federal Reserve", url: "https://www.federalreserve.gov/feeds/press_monetary.xml", host: "federalreserve.gov" },
  { source: "European Central Bank", url: "https://www.ecb.europa.eu/rss/press.html", host: "ecb.europa.eu" },
];
/** The calendar's host limits how often its files may be read, and asks for a pause after a refusal. */
const REFRESH_SECONDS = 3300; // a little under an hour, so an hourly run is never just too early
const RETRY_SECONDS = 900;
const TIMEOUT_MS = 10_000;
const MAX_HEADLINES = 4; // per bank
/** Pairs measured per run, 1 Twelve Data credit each. The rest follow in the next run. */
const REACTIONS_PER_RUN = 4;

const CALENDAR = "news:calendar";
const BANKS = "news:headlines";
const TRIED = "news:tried";
const REACTIONS = "news:reactions";

interface StoredCalendar {
  events: NewsEvent[];
  fetchedAt: number;
  /** The week it covers ends here (unix sec). */
  until: number;
}
interface StoredHeadlines { items: Headline[]; fetchedAt: number }
interface Tried { at: number; calendarError: string | null; headlinesError: string | null }

const nowSec = () => Math.floor(Date.now() / 1000);

async function get(url: string): Promise<string> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "User-Agent": "news-calendar-reader/1.0" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

const why = (e: unknown) => {
  const err = e as Error & { cause?: { code?: string } };
  const code = err.cause?.code;
  if (err.name === "TimeoutError") return "no answer in time";
  if (err instanceof SyntaxError) return "the answer was not a calendar";
  // Same cause as for Twelve Data: see lib/server/system-ca.ts.
  if (code && /CERT|SIGNATURE/.test(code)) return `the secure connection is not trusted, ${code}`;
  return code ? `no connection, ${code}` : err.message;
};

async function refreshCalendar(now: number): Promise<string | null> {
  try {
    const db = await store();
    const fresh = parseCalendar(JSON.parse(await get(CALENDAR_URL)));
    const old = await db.getState<StoredCalendar>(CALENDAR);
    await db.setState(CALENDAR, { events: mergeCalendar(old?.events ?? [], fresh, now), fetchedAt: now, until: calendarEnd(fresh) } satisfies StoredCalendar);
    return null;
  } catch (e) {
    return why(e);
  }
}

async function refreshHeadlines(now: number): Promise<string | null> {
  const db = await store();
  const old = await db.getState<StoredHeadlines>(BANKS);
  const failed: string[] = [];
  const lists = await Promise.all(
    HEADLINES.map(async (h) => {
      try {
        const items = parseRss(await get(h.url), h.source, h.host);
        if (!items.length) throw new Error("no headlines in the answer");
        return items.sort((a, b) => b.time - a.time).slice(0, MAX_HEADLINES);
      } catch (e) {
        failed.push(`${h.source}: ${why(e)}`);
        return (old?.items ?? []).filter((i) => i.source === h.source);
      }
    }),
  );
  await db.setState(BANKS, { items: lists.flat().sort((a, b) => b.time - a.time), fetchedAt: now } satisfies StoredHeadlines);
  return failed.length ? failed.join("; ") : null;
}

/** Fetch the news again if the last try is old enough. Never throws. */
export async function refreshNews(): Promise<void> {
  try {
    const db = await store();
    const now = nowSec();
    const due = async () => {
      const last = await db.getState<Tried>(TRIED);
      return !last || now - last.at >= (last.calendarError || last.headlinesError ? RETRY_SECONDS : REFRESH_SECONDS);
    };
    if (!(await due()) || !(await db.acquireLease("news", 60))) return;
    try {
      if (!(await due())) return; // another run finished just before this one got the lease
      const [calendarError, headlinesError] = await Promise.all([refreshCalendar(now), refreshHeadlines(now)]);
      await db.setState(TRIED, { at: now, calendarError, headlinesError } satisfies Tried);
    } finally {
      await db.releaseLease("news");
    }
  } catch (e) {
    console.warn(`[news] refresh failed: ${(e as Error).message}`);
  }
}

export interface EngineNews {
  events: NewsEvent[];
  /** Set when the pause is on but can't work. Signals go on without it. */
  problem: string | null;
}

/** The calendar for the news pause. Empty when the pause is off. Never throws. */
export async function newsForEngine(settings: Settings): Promise<EngineNews> {
  if (!settings.news.pause) return { events: [], problem: null };
  try {
    const cal = await (await store()).getState<StoredCalendar>(CALENDAR);
    // Outside the week it covers, upcoming events are unknown. At the weekend that is normal.
    const ok = cal && (nowSec() < cal.until || isWeekend(nowSec()));
    return { events: cal?.events ?? [], problem: ok ? null : "News pause not working: no current calendar" };
  } catch (e) {
    return { events: [], problem: `News pause not working: ${(e as Error).message}` };
  }
}

/**
 * Measure how price moved after recent high-impact events, from 15-minute candles. Real prices
 * only (the demo feed runs on its own clock). Returns the Twelve Data credits used. Never throws.
 */
export async function measureReactions(feed: Pick<Feed, "kind" | "confirmBars">, pairs: string[]): Promise<number> {
  if (feed.kind !== "twelvedata") return 0;
  let credits = 0;
  try {
    const db = await store();
    const now = nowSec();
    const cal = await db.getState<StoredCalendar>(CALENDAR);
    let done = (await db.getState<Reactions>(REACTIONS)) ?? {};
    const jobs = reactionJobs(pairs, cal?.events ?? [], done, now).slice(0, REACTIONS_PER_RUN);
    for (const job of jobs) {
      credits++;
      const bars = await feed.confirmBars(job.pair, job.since);
      done = { ...done, ...Object.fromEntries(job.times.map((t) => [reactionKey(job.pair, t), reaction(job.pair, bars, t)])) };
      await db.setState(REACTIONS, pruneReactions(done, now));
    }
  } catch (e) {
    console.warn(`[news] price reactions failed: ${(e as Error).message}`);
  }
  return credits;
}

/** Everything the News page, the dashboard line and the signal card need. */
export async function newsSnapshot() {
  await refreshNews();
  const db = await store();
  const [cal, banks, tried, reactions, settings] = await Promise.all([
    db.getState<StoredCalendar>(CALENDAR),
    db.getState<StoredHeadlines>(BANKS),
    db.getState<Tried>(TRIED),
    db.getState<Reactions>(REACTIONS),
    db.getSettings(),
  ]);
  const now = nowSec();
  return {
    now,
    events: NewsEventSchema.array().catch([]).parse(cal?.events ?? []),
    /** False when there is no calendar for the current week. */
    current: !!cal && now < cal.until,
    fetchedAt: cal?.fetchedAt ?? null,
    headlines: banks?.items ?? [],
    reactions: reactions ?? {},
    errors: { calendar: tried?.calendarError ?? null, headlines: tried?.headlinesError ?? null },
    pairs: settings.pairs,
    pause: settings.news,
  };
}
export type NewsSnapshot = Awaited<ReturnType<typeof newsSnapshot>>;
