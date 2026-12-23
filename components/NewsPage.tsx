"use client";

import Link from "next/link";
import { useState } from "react";
import { DirectionArrow } from "./DirectionMark";
import { NewsSkeleton } from "./LoadingSkeletons";
import { IMPACT_TEXT, ImpactBars } from "./NewsNotice";
import { eventsFor, reactionKey, type Impact, type NewsEvent, type Reaction } from "@/lib/engine/news";
import { CURRENCY_NAME, explainEvent, STUDY } from "@/lib/engine/newsGuide";
import { instrument } from "@/lib/engine/pips";
import { clockText, dayText, reloadNews, shortTime, useNews, whenText } from "@/lib/client/news";
import { ui } from "@/lib/client/ui";
import type { NewsSnapshot } from "@/lib/server/news";

const LEVELS: { id: string; label: string; impacts: Impact[] }[] = [
  { id: "high", label: "High", impacts: ["high"] },
  { id: "medium", label: "High and medium", impacts: ["high", "medium"] },
  { id: "all", label: "All", impacts: ["high", "medium", "low", "holiday"] },
];

export function NewsPage() {
  const { data, error, now } = useNews();
  return (
    <div className={`${ui.page} max-w-6xl`}>
      <h1 className={ui.title}>News</h1>
      <p className={ui.intro}>
        Scheduled economic news that can move your pairs. It tells you when price may jump, not which way, so use it to plan around risk and not as a buy or sell signal.
      </p>
      {data ? (
        <Loaded data={data} now={now} error={error} />
      ) : error ? (
        <div role="alert" className={`${ui.alert} mt-4 max-w-md`}>
          <p className="text-sm text-body">News could not be loaded. {error}</p>
          <button type="button" onClick={() => void reloadNews()} className={`${ui.btnSecondary} mt-3`}>Try again</button>
        </div>
      ) : (
        <NewsSkeleton />
      )}
      <Guide />
    </div>
  );
}

function Loaded({ data, now, error }: { data: NewsSnapshot; now: number; error: string | null }) {
  return (
    <>
      <Problems data={data} error={error} />
      <div className="mt-5 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(320px,1fr)]">
        <Calendar data={data} now={now} />
        {/* First on phones: the next event matters more than the full list. */}
        <div className="order-first flex flex-col gap-4 lg:order-none">
          <NextUp data={data} now={now} />
          <PauseCard data={data} />
          <Headlines data={data} now={now} />
        </div>
      </div>
    </>
  );
}

function Problems({ data, error }: { data: NewsSnapshot; error: string | null }) {
  const lines = [
    !data.current && (data.events.length
      ? `The calendar is out of date${data.errors.calendar ? ` (${data.errors.calendar})` : ""}. Upcoming events may be missing. The new week is usually published on Sunday.`
      : `The calendar could not be downloaded${data.errors.calendar ? ` (${data.errors.calendar})` : ""}. The app tries again every 15 minutes.`),
    !data.current && data.pause.pause && "The news pause can't work without a current calendar, so new signals are not being held back.",
    data.current && data.errors.calendar && `The last calendar update failed (${data.errors.calendar}). Showing the copy from ${shortTime(data.fetchedAt ?? 0)}.`,
    error && `The page could not be updated. ${error}`,
  ].filter((x): x is string => !!x);
  if (!lines.length) return null;
  return (
    <div role="status" className={`${ui.alert} mt-4 flex flex-col gap-1 text-sm text-body`}>
      {lines.map((l) => <p key={l}>{l}</p>)}
    </div>
  );
}

/** Watched pairs this currency moves. */
const pairsFor = (currency: string, pairs: string[]) => pairs.filter((p) => instrument(p).newsCurrencies.includes(currency));

function NextUp({ data, now }: { data: NewsSnapshot; now: number }) {
  const upcoming = data.pairs.flatMap((p) => eventsFor(p, data.events, now, Infinity)).sort((a, b) => a.time - b.time);
  const e = upcoming[0];
  const same = e ? [...new Set(upcoming.filter((x) => x.time === e.time && x.title !== e.title).map((x) => `${x.currency} ${x.title}`))] : [];
  return (
    <section aria-labelledby="next-heading" className={ui.card}>
      <h2 id="next-heading" className={ui.cardLabel}>Next big news for your pairs</h2>
      {e ? (
        <>
          <p className="mt-2 text-xl font-extrabold tracking-tight">{e.currency} {e.title}</p>
          <p className="mt-1 text-sm text-body">
            <span className="font-bold text-text">{whenText(e.time, now)}</span>, {shortTime(e.time)} your time
          </p>
          {same.length > 0 && <p className="mt-1 text-sm text-muted">At the same time: {same.join(", ")}</p>}
          <p className="mt-3 text-sm text-muted">Can move {pairsFor(e.currency, data.pairs).join(", ")}</p>
          <p className="mt-3 text-sm leading-relaxed text-body">{explainEvent(e).effect}</p>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted">{data.current ? "No more high-impact news for your pairs this week." : "Unknown until the calendar is updated."}</p>
      )}
    </section>
  );
}

function PauseCard({ data }: { data: NewsSnapshot }) {
  const { pause, before, after } = data.pause;
  return (
    <section aria-labelledby="pause-heading" className={ui.card}>
      <h2 id="pause-heading" className={ui.cardLabel}>News pause</h2>
      <p className="mt-2 text-sm leading-relaxed text-body">
        <span className="font-bold text-text">{!pause ? "Off" : data.current ? "On" : "On, but not working until the calendar is updated"}.</span>{" "}
        {pause
          ? `No new signals from ${before} minutes before to ${after} minutes after high-impact news. Orders already waiting are not cancelled.`
          : "Signals appear as usual, with a warning when big news is close."}{" "}
        <Link href="/settings#news" className={ui.link}>Change in Settings</Link>
      </p>
    </section>
  );
}

function Headlines({ data, now }: { data: NewsSnapshot; now: number }) {
  return (
    <section aria-labelledby="banks-heading" className={ui.card}>
      <h2 id="banks-heading" className={ui.cardLabel}>From the central banks</h2>
      {data.errors.headlines && <p className="mt-2 text-xs text-muted">Not fully up to date ({data.errors.headlines}).</p>}
      {data.headlines.length ? (
        <ul className="mt-2 divide-y divide-rule">
          {data.headlines.map((h) => (
            <li key={h.link} className="py-2.5 text-sm">
              <a href={h.link} target="_blank" rel="noopener noreferrer" className="font-semibold text-text [overflow-wrap:anywhere] hover:text-entry hover:underline">
                {h.title}<span className="sr-only"> (opens in a new tab)</span>
              </a>
              <p className="mt-0.5 text-xs text-muted">{h.source}, {whenText(h.time, now)}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">No headlines yet.</p>
      )}
    </section>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange(v: T): void }) {
  return (
    <div className="flex rounded-full border border-rule p-0.5 text-xs" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          aria-pressed={value === o.id}
          className={`min-h-9 rounded-full px-3 font-semibold lg:min-h-7 ${value === o.id ? "bg-text text-ink" : "text-muted hover:text-text"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Calendar({ data, now }: { data: NewsSnapshot; now: number }) {
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [level, setLevel] = useState("high");
  const [earlier, setEarlier] = useState(false);
  const impacts = LEVELS.find((l) => l.id === level)!.impacts;
  const shown = data.events.filter((e) => impacts.includes(e.impact) && (scope === "all" || pairsFor(e.currency, data.pairs).length > 0));
  const today = new Date(now * 1000).setHours(0, 0, 0, 0) / 1000;
  const past = shown.filter((e) => e.time < today);
  const list = earlier ? shown : shown.filter((e) => e.time >= today);
  const days = new Map<string, NewsEvent[]>();
  for (const e of list) days.set(dayText(e.time), [...(days.get(dayText(e.time)) ?? []), e]);

  return (
    <section aria-labelledby="calendar-heading" className={ui.card}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="calendar-heading" className={`${ui.cardTitle} mr-auto`}>This week</h2>
        <Choice<"mine" | "all"> label="Show events for" value={scope} onChange={setScope} options={[{ id: "mine", label: "My pairs" }, { id: "all", label: "All" }]} />
        <Choice label="Impact" value={level} onChange={setLevel} options={LEVELS} />
      </div>
      <p className={ui.cardNote}>Times are in your time zone. Open an event to see what it usually does.</p>

      {past.length > 0 && (
        <button type="button" onClick={() => setEarlier(!earlier)} aria-expanded={earlier} className={`${ui.btnSecondary} mt-3`}>
          {earlier ? "Hide earlier events" : `Show ${past.length} earlier ${past.length === 1 ? "event" : "events"}`}
        </button>
      )}

      {[...days].map(([day, events]) => (
        <section key={day} aria-label={day} className="mt-4">
          <h3 className="text-sm font-bold text-text">{day}{events[0].time >= today && events[0].time < today + 86400 ? " (today)" : ""}</h3>
          <ul className="mt-2 flex flex-col gap-1.5">
            {events.map((e) => <EventRow key={`${e.time}|${e.currency}|${e.title}`} e={e} data={data} now={now} />)}
          </ul>
        </section>
      ))}
      {days.size === 0 && (
        <p className={`${ui.empty} mt-4`}>
          {shown.length ? "Nothing left from today on." : data.events.length ? "No events match these filters." : "No calendar yet."}
        </p>
      )}

      <p className="mt-4 text-xs text-muted">
        Calendar:{" "}
        <a href="https://www.forexfactory.com/calendar" target="_blank" rel="noopener noreferrer" className={ui.link}>
          Forex Factory<span className="sr-only"> (opens in a new tab)</span>
        </a>
        {data.fetchedAt ? `, updated ${shortTime(data.fetchedAt)}` : ""}. It has no results, so check them there. Surprise news is not listed.
      </p>
    </section>
  );
}

function EventRow({ e, data, now }: { e: NewsEvent; data: NewsSnapshot; now: number }) {
  const { what, effect } = explainEvent(e);
  const pairs = pairsFor(e.currency, data.pairs);
  const done = e.time < now;
  const reactions = pairs.flatMap((p) => {
    const r = data.reactions[reactionKey(p, e.time)];
    return r ? [{ pair: p, r }] : [];
  });
  return (
    <li>
      <details className="group rounded-lg bg-raised">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2.5 text-sm [&::-webkit-details-marker]:hidden">
          {/* Holidays last all day; the feed's time for them means nothing. */}
          <span className={`price w-[4.75rem] shrink-0 ${done ? "text-muted" : "text-text"}`}>{e.impact === "holiday" ? "All day" : clockText(e.time)}</span>
          <span className="w-9 shrink-0 font-bold"><abbr title={CURRENCY_NAME[e.currency] ?? e.currency} className="no-underline">{e.currency}</abbr></span>
          <span className={`flex w-[4.75rem] shrink-0 items-center gap-1.5 text-xs ${e.impact === "high" ? "font-bold text-text" : "text-muted"}`}>
            <ImpactBars impact={e.impact} />{IMPACT_TEXT[e.impact]}
          </span>
          <span className={`min-w-40 flex-1 font-semibold ${done ? "text-muted" : "text-text"}`}>{e.title}{done && <span className="sr-only"> (past)</span>}</span>
          {(e.forecast || e.previous) && (
            <span className="flex gap-3 text-xs text-muted">
              {e.forecast && <span>Forecast <span className="price text-body">{e.forecast}</span></span>}
              {e.previous && <span>Previous <span className="price text-body">{e.previous}</span></span>}
            </span>
          )}
          <svg viewBox="0 0 10 6" aria-hidden="true" className="h-1.5 w-2.5 shrink-0 fill-none stroke-current text-muted group-open:rotate-180" strokeWidth="1.5"><path d="m1 1 4 4 4-4" /></svg>
        </summary>
        <div className="border-t border-rule px-3 py-3 text-sm leading-relaxed text-body">
          <p>{what}</p>
          <p className="mt-1.5">{effect}</p>
          <p className="mt-1.5 text-muted">{pairs.length ? `Can move ${pairs.join(", ")}.` : "Doesn't directly affect your pairs."}</p>
          {reactions.length > 0 && <Reactions rows={reactions} />}
          {done && e.impact === "high" && pairs.length > 0 && reactions.length === 0 && (
            <p className="mt-1.5 text-muted">{now - e.time < 2 * 3600 ? "How price reacted appears here about an hour and a half after the release." : "No price reaction was recorded."}</p>
          )}
        </div>
      </details>
    </li>
  );
}

function Move({ v }: { v: number }) {
  return (
    <span className="price inline-flex items-center gap-1 text-text">
      {v !== 0 && <DirectionArrow buy={v > 0} />}
      <span className="sr-only">{v > 0 ? "up" : v < 0 ? "down" : ""}</span>
      {Math.abs(v).toFixed(1)}
    </span>
  );
}

function Reactions({ rows }: { rows: { pair: string; r: Reaction }[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full max-w-md text-left text-xs">
        <caption className="pb-1 text-left font-bold text-text">What price did, in pips</caption>
        <thead className="text-muted">
          <tr>
            <th scope="col" className="py-1 pr-3 font-semibold">Pair</th>
            <th scope="col" className="py-1 pr-3 font-semibold">First 15 min</th>
            <th scope="col" className="py-1 pr-3 font-semibold">High to low</th>
            <th scope="col" className="py-1 font-semibold">First hour</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ pair, r }) => (
            <tr key={pair} className="border-t border-rule">
              <th scope="row" className="py-1.5 pr-3 font-semibold text-text">{pair}</th>
              <td className="py-1.5 pr-3"><Move v={r.move15} /></td>
              <td className="price py-1.5 pr-3">{r.range15.toFixed(1)}</td>
              <td className="py-1.5"><Move v={r.move60} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Guide() {
  const points = "mt-2 flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed text-body marker:text-muted";
  return (
    <section aria-labelledby="guide-heading" className={`${ui.card} mt-4`}>
      <h2 id="guide-heading" className={ui.cardTitle}>How news moves price</h2>
      <p className="mt-2 max-w-[75ch] text-sm leading-relaxed text-body">
        Traders act on the forecast before a release. What moves price is the surprise: how far the real number lands from that forecast. The first jump is often over within minutes, but price keeps swinging more than usual for an hour or longer.
      </p>

      {/* Outside the scrolling box, so it isn't cut off on phones. */}
      <h3 id="study-heading" className="mt-4 text-sm font-bold text-text">Typical size of the first 15 minutes, in pips (an ordinary day in brackets)</h3>
      <div role="region" aria-labelledby="study-heading" tabIndex={0} className="mt-1 overflow-x-auto rounded-md">
        <table aria-labelledby="study-heading" className="w-full min-w-[520px] text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="sticky left-0 bg-panel py-2 pr-3 font-semibold">Release</th>
              {STUDY.pairs.map((p) => <th key={p} scope="col" className="py-2 pr-3 text-right font-semibold">{p}</th>)}
            </tr>
          </thead>
          <tbody>
            {STUDY.releases.map((r) => (
              <tr key={r.name} className="border-t border-rule">
                <th scope="row" className="sticky left-0 bg-panel py-2 pr-3 font-semibold text-text">{r.name} <span className="block text-xs font-normal text-muted">about {r.count} releases</span></th>
                {r.pips.map(([after, normal], i) => (
                  <td key={STUDY.pairs[i]} className="price py-2 pr-3 text-right text-text">{after} <span className="text-muted">({normal})</span></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={ui.cardNote}>
        Middle value from high to low, on this app&apos;s own price history, {STUDY.period}. Jobs and inflation moves were still about one and a half times normal an hour later. After Fed decisions, moves were still about twice normal two hours later.
      </p>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-bold text-text">What watching news is good for</h3>
          <ul className={points}>
            <li>You know the risky times in advance.</li>
            <li>It explains sudden spikes that no chart pattern shows.</li>
            <li>You can choose to stay out, or trade smaller, before a big release.</li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-bold text-text">Where it falls short</h3>
          <ul className={points}>
            <li>It doesn&apos;t tell you the direction. Four hours after these releases, price was still going the way it first jumped only about half the time (46% to 57%, depending on the pair).</li>
            <li>The gap between buy and sell prices can widen at the release, and a stop can fill at a worse price than you set.</li>
            <li>Surprise events, such as wars or unplanned statements, are on no calendar.</li>
            <li>Staying out also means missing good trades.</li>
          </ul>
        </div>
      </div>

      <h3 className="mt-5 text-sm font-bold text-text">Does pausing around news help these setups?</h3>
      <p className="mt-2 max-w-[75ch] text-sm leading-relaxed text-body">
        Not proven. We tested pausing from 30 minutes before to 60 minutes after, up to April 2025. The Daily high/low sweep stayed at about 0R a trade (289 trades without the pause, 274 with it). The 1h sweep lost a little less: 0.07R a trade instead of 0.11R (140 trades instead of 171), a difference small enough to be luck. The test can&apos;t show worse fills at the release, which is the main reason to pause.
      </p>
    </section>
  );
}
