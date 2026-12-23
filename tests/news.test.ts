import { describe, expect, it } from "vitest";
import { evaluate } from "@/lib/engine/evaluate";
import {
  calendarEnd, eventsFor, mergeCalendar, newsNear, parseCalendar, parseRss, pausedBy, pruneReactions, reaction, reactionJobs, reactionKey, type NewsEvent,
} from "@/lib/engine/news";
import { explainEvent } from "@/lib/engine/newsGuide";
import { SUPPORTED_PAIRS, instrument } from "@/lib/engine/pips";
import { applyPreset, PRESETS, presetMatches } from "@/lib/engine/presets";
import { applyRisk } from "@/lib/engine/risk";
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from "@/lib/engine/schema";
import type { Candle } from "@/lib/engine/types";
import { SyntheticMarket } from "@/lib/market/synthetic";

const at = (iso: string) => Date.parse(iso) / 1000;
const event = (time: number, over: Partial<NewsEvent> = {}): NewsEvent => ({ time, currency: "USD", title: "Test Jobs Report", impact: "high", forecast: "", previous: "", ...over });
const row = (date: string, over: Record<string, unknown> = {}) => ({ title: "Test CPI", country: "USD", date, impact: "High", forecast: "0.3%", previous: "0.2%", ...over });

describe("calendar feed", () => {
  it("applies each row's own UTC offset, in winter and in summer", () => {
    const [winter] = parseCalendar([row("2026-12-10T08:30:00-05:00")]);
    const [summer] = parseCalendar([row("2026-07-10T08:30:00-04:00")]);
    expect(winter.time).toBe(at("2026-12-10T13:30:00Z"));
    expect(summer.time).toBe(at("2026-07-10T12:30:00Z"));
    expect(winter).toMatchObject({ currency: "USD", title: "Test CPI", impact: "high", forecast: "0.3%", previous: "0.2%" });
  });

  it("skips rows it can't read and sorts the rest", () => {
    const got = parseCalendar([
      row("2026-12-11T08:30:00-05:00"),
      row("2026-12-10T08:30:00-05:00", { forecast: null }),
      row("not a date"),
      row("2026-12-10T08:30:00"), // no offset: the time would be a guess
      row("2026-12-10T08:30:00-05:00", { impact: "Unknown" }),
      { title: "No date" },
      null,
    ]);
    expect(got.map((e) => e.time)).toEqual([at("2026-12-10T13:30:00Z"), at("2026-12-11T13:30:00Z")]);
    expect(got[0].forecast).toBe("");
  });

  it("refuses an empty or malformed file, so the last good calendar is kept", () => {
    expect(() => parseCalendar([])).toThrow();
    expect(() => parseCalendar({ error: "Request Denied" })).toThrow();
    expect(() => parseCalendar([{ nope: 1 }])).toThrow();
  });

  it("replaces the week it covers, keeps recent past events and drops old ones", () => {
    const now = at("2026-12-14T12:00:00Z");
    const lastWeek = event(at("2026-12-09T19:00:00Z"), { title: "Last week" });
    const ancient = event(at("2026-10-01T13:30:00Z"), { title: "Ancient" });
    const moved = event(at("2026-12-15T13:30:00Z"), { title: "Moved" });
    const fresh = [event(at("2026-12-14T09:00:00Z"), { title: "Monday" }), event(at("2026-12-16T13:30:00Z"), { title: "Moved" })];
    expect(mergeCalendar([ancient, lastWeek, moved], fresh, now).map((e) => e.title)).toEqual(["Last week", "Monday", "Moved"]);
    expect(mergeCalendar([ancient, lastWeek, moved], fresh, now).at(-1)!.time).toBe(at("2026-12-16T13:30:00Z"));
    expect(mergeCalendar([lastWeek], [], now)).toEqual([lastWeek]);
  });

  it("knows when its week ends: Sunday 00:00 in New York", () => {
    expect(calendarEnd([event(at("2026-12-20T19:30:00-05:00"))])).toBe(at("2026-12-27T00:00:00-05:00"));
    expect(calendarEnd([event(at("2026-12-21T02:00:00-05:00"))])).toBe(at("2026-12-27T00:00:00-05:00"));
    expect(calendarEnd([event(at("2026-12-20T00:00:00-05:00"))])).toBe(at("2026-12-27T00:00:00-05:00"));
    // The week US clocks go back (1 Nov 2026) ends on winter time.
    expect(calendarEnd([event(at("2026-11-01T00:00:00-04:00"))])).toBe(at("2026-11-08T00:00:00-05:00"));
    expect(calendarEnd([])).toBe(0);
  });
});

describe("which pairs an event moves", () => {
  const t = at("2026-12-10T13:30:00Z");
  const all = [event(t), event(t, { currency: "JPY" }), event(t, { currency: "EUR", impact: "medium" }), event(t, { impact: "holiday" })];

  it("uses both currencies of a pair, and US news for gold", () => {
    expect(eventsFor("USD/JPY", all, t, t).map((e) => e.currency)).toEqual(["USD", "JPY"]);
    expect(eventsFor("XAU/USD", all, t, t).map((e) => e.currency)).toEqual(["USD"]);
    expect(eventsFor("EUR/GBP", all, t, t)).toEqual([]);
    expect(eventsFor("EUR/GBP", all, t, t, ["high", "medium"]).map((e) => e.currency)).toEqual(["EUR"]);
  });

  it("lists news currencies for every supported pair", () => {
    for (const p of SUPPORTED_PAIRS) expect(instrument(p).newsCurrencies, p).toEqual(p === "XAU/USD" ? ["USD"] : p.split("/"));
  });
});

describe("news pause", () => {
  const t = at("2026-12-10T13:30:00Z");
  const on = { pause: true, before: 30, after: 60 };

  it("covers the window up to its edges and nothing outside it", () => {
    const paused = (min: number) => pausedBy("EUR/USD", t + min * 60, [event(t)], on) !== null;
    expect([-31, -30, 0, 60, 61].map(paused)).toEqual([false, true, true, true, false]);
  });

  it("ignores other currencies and lower impact, and does nothing when off", () => {
    expect(pausedBy("EUR/GBP", t, [event(t)], on)).toBeNull();
    expect(pausedBy("EUR/USD", t, [event(t, { impact: "medium" })], on)).toBeNull();
    expect(pausedBy("EUR/USD", t, [event(t)], { ...on, pause: false })).toBeNull();
    expect(pausedBy("EUR/USD", t, [], on)).toBeNull();
  });

  it("rejects a signal with the event's name", () => {
    const open = at("2026-12-14T13:00:00Z");
    const candles: Candle[] = Array.from({ length: 20 }, (_, i) => ({ time: open - (20 - i) * 900, open: 1.1, high: 1.1005, low: 1.0995, close: 1.1 }));
    const raw = { direction: "BUY" as const, entry: 1.1, structureLevel: 1.0985, confluence: 0.6, notes: [], indicators: {}, setup: "test" };
    const ctx = { pair: "EUR/USD", candles, atr: 0.001, closeTime: open, risk: DEFAULT_SETTINGS.risk, sessions: DEFAULT_SETTINGS.sessions, blockWeekend: true };
    expect(applyRisk(raw, ctx).ok).toBe(true);
    expect(applyRisk(raw, { ...ctx, news: event(open) })).toEqual({ ok: false, reason: "news (USD Test Jobs Report)" });
  });

  it("changes no signal while it is off, and holds signals back when it is on", () => {
    const base: Settings = { ...DEFAULT_SETTINGS, timeframe: "4h", sessions: ["asia", "london", "newyork", "overlap"], blockWeekend: false };
    const candles = new SyntheticMarket("EUR/USD", 42).history(1500, at("2026-12-14T12:00:00Z"), 14400);
    // One event at every candle close.
    const news = candles.map((c) => event(c.time + 14400));
    const run = (s: Settings, n?: NewsEvent[]) =>
      candles.slice(300).map((_, i) => evaluate("EUR/USD", candles.slice(Math.max(0, i - 100), i + 301), s, "4h", n));
    const plain = run(base);
    expect(plain.some((r) => r.kind === "signal")).toBe(true);
    expect(run(base, news)).toEqual(plain);
    const paused = run({ ...base, news: { pause: true, before: 0, after: 0 } }, news);
    expect(paused.some((r) => r.kind === "signal")).toBe(false);
    expect(paused.some((r) => r.kind === "none" && r.reason.startsWith("rejected: news"))).toBe(true);
  });
});

describe("news settings", () => {
  it("is off for settings saved before it existed", () => {
    const old: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete old.news;
    expect(SettingsSchema.parse(old).news).toEqual({ pause: false, before: 30, after: 60 });
  });

  it("is kept when a setup is chosen, and does not stop a setup from matching", () => {
    const mine: Settings = { ...DEFAULT_SETTINGS, news: { pause: true, before: 120, after: 15 } };
    for (const p of PRESETS) {
      const s = applyPreset(mine, p);
      expect(s.news).toEqual(mine.news);
      expect(presetMatches(p, s)).toBe(true);
    }
  });
});

describe("price reaction", () => {
  const t = at("2026-12-10T13:30:00Z");
  const bar = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: t + i * 900, open, high, low, close });
  const bars = [bar(-1, 1.1, 1.1001, 1.0999, 1.1), bar(0, 1.1, 1.103, 1.099, 1.102), bar(1, 1.102, 1.102, 1.1, 1.1), bar(2, 1.1, 1.1, 1.098, 1.099), bar(3, 1.099, 1.0995, 1.098, 1.0985)];

  it("measures the first 15 minutes and the first hour in pips", () => {
    expect(reaction("EUR/USD", bars, t)).toEqual({ range15: 40, move15: 20, move60: -15 });
    // A release a few minutes into a candle counts from that candle.
    expect(reaction("EUR/USD", bars, t + 300)).toEqual({ range15: 40, move15: 20, move60: -15 });
  });

  it("uses the pip size of yen pairs and gold", () => {
    const scaled = (k: number) => bars.map((b) => ({ ...b, open: b.open * k, high: b.high * k, low: b.low * k, close: b.close * k }));
    expect(reaction("USD/JPY", scaled(100), t)?.range15).toBe(40);
    expect(reaction("XAU/USD", scaled(1000), t)?.range15).toBe(40);
  });

  it("is null when a candle is missing", () => {
    expect(reaction("EUR/USD", bars.filter((b) => b.time !== t + 1800), t)).toBeNull();
    expect(reaction("EUR/USD", [], t)).toBeNull();
  });

  it("asks once per pair, only for finished events of the last day", () => {
    const now = t + 2 * 3600;
    const events = [event(t), event(t, { title: "Same time" }), event(t - 2 * 86400), event(now - 600), event(t, { currency: "JPY", impact: "low" })];
    expect(reactionJobs(["EUR/USD", "EUR/GBP"], events, {}, now)).toEqual([{ pair: "EUR/USD", times: [t], since: t }]);
    expect(reactionJobs(["EUR/USD"], events, { [reactionKey("EUR/USD", t)]: null }, now)).toEqual([]);
  });

  it("forgets reactions with their events", () => {
    const r = { [reactionKey("EUR/USD", t)]: null, [reactionKey("EUR/USD", t - 70 * 86400)]: null };
    expect(Object.keys(pruneReactions(r, t))).toEqual([reactionKey("EUR/USD", t)]);
  });
});

describe("headlines", () => {
  const item = (title: string, link: string, date = "<![CDATA[Wed, 9 Dec 2026 19:00:00 GMT]]>") => `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate></item>`;
  const parse = (...items: string[]) => parseRss(`<?xml version="1.0"?><rss><channel><title>Bank</title>${items.join("")}</channel></rss>`, "Fed", "example.gov");

  it("reads plain and CDATA items", () => {
    expect(parse(item("<![CDATA[Rate decision]]>", "<![CDATA[https://www.example.gov/a.htm]]>"), item("Q&amp;A on &#39;rates&#39;", "https://example.gov/b", "Mon, 21 Dec 2026 17:53:03 +0100"))).toEqual([
      { source: "Fed", title: "Rate decision", link: "https://www.example.gov/a.htm", time: at("2026-12-09T19:00:00Z") },
      { source: "Fed", title: "Q&A on 'rates'", link: "https://example.gov/b", time: at("2026-12-21T16:53:03Z") },
    ]);
    expect(parse(item("&amp;lt;b&amp;gt;", "https://example.gov/c"))[0].title).toBe("&lt;b&gt;");
  });

  it("drops links that are not https on the publisher's own site, and broken items", () => {
    expect(
      parse(
        item("a", "http://example.gov/a"),
        item("b", "https://example.gov.evil.test/b"),
        item("c", "https://notexample.gov/c"),
        item("d", "javascript:alert(1)"),
        item("e", "https://example.gov/e", "soon"),
        item("", "https://example.gov/f"),
      ),
    ).toEqual([]);
    expect(parseRss("<html>403</html>", "Fed", "example.gov")).toEqual([]);
  });
});

describe("warning on a signal", () => {
  const now = at("2026-12-10T12:00:00Z");
  const sig = { pair: "EUR/USD", active: true, status: "pending", feed: "twelvedata", valid_until: "2026-12-10T20:00:00Z" };

  it("looks as far as a waiting order's deadline, or a day ahead for a running trade", () => {
    const soon = event(now + 3 * 3600);
    const late = event(now + 20 * 3600);
    expect(newsNear(sig, [soon, late], now)).toEqual({ event: soon, more: 0 });
    expect(newsNear({ ...sig, status: "open" }, [soon, late], now)).toEqual({ event: soon, more: 1 });
    expect(newsNear(sig, [late], now)).toBeNull();
    expect(newsNear({ ...sig, status: "open", valid_until: null }, [event(now + 25 * 3600)], now)).toBeNull();
  });

  it("counts releases at the same moment once, and still shows one from the last hour", () => {
    const t = now + 3600;
    expect(newsNear(sig, [event(t), event(t, { title: "Other" })], now)?.more).toBe(0);
    expect(newsNear(sig, [event(now - 1800)], now)?.event.time).toBe(now - 1800);
    expect(newsNear(sig, [event(now - 3700)], now)).toBeNull();
  });

  it("skips finished and demo signals", () => {
    expect(newsNear({ ...sig, active: false }, [event(now + 60)], now)).toBeNull();
    expect(newsNear({ ...sig, feed: "demo" }, [event(now + 60)], now)).toBeNull();
  });
});

describe("event explanations", () => {
  const effect = (title: string, currency = "USD") => explainEvent({ title, currency, impact: "high" }).effect;

  it("knows that higher unemployment is bad for a currency, unlike most numbers", () => {
    expect(effect("Unemployment Rate")).toContain("weakens the US dollar and helps gold");
    expect(effect("Unemployment Claims")).toContain("weakens");
    expect(effect("Non-Farm Employment Change")).toContain("lifts the US dollar and weighs on gold");
    expect(effect("Core CPI m/m")).toContain("lifts");
    expect(effect("Official Bank Rate", "GBP")).toBe(
      "A higher number than forecast usually lifts the British pound; a lower one usually does the opposite. In line with the forecast, often little happens.",
    );
  });

  it("gives no direction for speeches, statements, holidays and unknown events", () => {
    for (const t of ["Fed Chair Speaks", "FOMC Statement", "RBA Rate Statement", "ECB Press Conference", "Something New"]) expect(effect(t), t).not.toMatch(/higher number/);
    expect(explainEvent({ title: "Bank Holiday", currency: "JPY", impact: "holiday" }).what).toContain("Banks are closed");
  });
});
