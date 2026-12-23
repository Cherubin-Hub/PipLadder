"use client";

import Link from "next/link";
import { useState } from "react";
import { DirectionArrow } from "./DirectionMark";
import { NewsSkeleton } from "./LoadingSkeletons";
import { NewsCalendar } from "./NewsCalendar";
import { IMPACT_TEXT } from "./NewsNotice";
import { reactionKey, type NewsEvent, type Reaction } from "@/lib/engine/news";
import { CURRENCY_NAME, explainEvent, explainResult, plainTitle, STUDY } from "@/lib/engine/newsGuide";
import { resultSource, surprise } from "@/lib/engine/newsResults";
import { instrument } from "@/lib/engine/pips";
import { clockText, dayKey, dayText, keyText, reloadNews, shortTime, useNews, weekOf, whenText } from "@/lib/client/news";
import { ui } from "@/lib/client/ui";
import type { NewsSnapshot } from "@/lib/server/news";

export function NewsPage() {
  const { data, error, now } = useNews();
  return (
    <div className={`${ui.page} max-w-6xl`}>
      <h1 className={ui.title}>News</h1>
      <p className={ui.intro}>
        Red days have big news that can move price a lot. News tells you when price may jump, not which way.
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
  const [day, setDay] = useState<string | null>(null);
  return (
    <>
      <Problems data={data} error={error} />
      <NextUp data={data} now={now} />
      <div className="mt-4 grid grid-cols-1 items-start gap-4 md:grid-cols-[300px_minmax(0,1fr)] lg:grid-cols-[340px_minmax(0,1fr)]">
        <NewsCalendar events={data.events} pairs={data.pairs} now={now} selected={day} onSelect={setDay} />
        <EventList data={data} now={now} day={day} onClear={() => setDay(null)} />
      </div>
      <Headlines data={data} now={now} />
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
  const upcoming = data.events.filter((e) => e.impact === "high" && e.time >= now && pairsFor(e.currency, data.pairs).length > 0);
  const e = upcoming[0];
  const { pause, before, after } = data.pause;
  return (
    <section aria-labelledby="next-heading" className={`${ui.card} mt-5`}>
      <h2 id="next-heading" className={ui.cardLabel}>Next big news</h2>
      {e ? (
        <>
          <p className="mt-1.5 text-xl font-extrabold tracking-tight">{e.currency} {plainTitle(e.title)}</p>
          <p className="mt-1 text-sm text-body">
            <span className="font-bold text-text">{whenText(e.time, now)}</span>, {e.planned ? `${dayText(e.time)}, ${clockText(e.time)}` : shortTime(e.time)} your time. Can move {pairsFor(e.currency, data.pairs).join(", ")}.
          </p>
        </>
      ) : (
        <p className="mt-1.5 text-sm text-muted">{data.current ? "No more big news for your pairs this week." : "Unknown until the calendar is updated."}</p>
      )}
      <p className="mt-3 border-t border-rule pt-3 text-xs leading-relaxed text-muted">
        News pause: <span className="font-bold text-text">{!pause ? "off" : data.current ? "on" : "on, but not working until the calendar is updated"}</span>.{" "}
        {pause ? `No new signals from ${before} minutes before to ${after} minutes after big news.` : "Signals show a warning when big news is close."}{" "}
        <Link href="/settings#news" className={ui.link}>Change</Link>
      </p>
    </section>
  );
}

function Headlines({ data, now }: { data: NewsSnapshot; now: number }) {
  return (
    <details className={`${ui.card} group mt-4`}>
      <FoldTitle>Fed and ECB headlines</FoldTitle>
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
    </details>
  );
}

function Chevron() {
  return <svg viewBox="0 0 10 6" aria-hidden="true" className="h-1.5 w-2.5 shrink-0 fill-none stroke-current text-muted group-open:rotate-180" strokeWidth="1.5"><path d="m1 1 4 4 4-4" /></svg>;
}

function FoldTitle({ children }: { children: React.ReactNode }) {
  return (
    <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between gap-3 rounded-md [&::-webkit-details-marker]:hidden">
      <h2 className={ui.cardTitle}>{children}</h2>
      <Chevron />
    </summary>
  );
}

function EventList({ data, now, day, onClear }: { data: NewsSnapshot; now: number; day: string | null; onClear(): void }) {
  const [smaller, setSmaller] = useState(false);
  const week = weekOf(now);
  const shown = data.events.filter((e) => {
    const key = dayKey(e.time);
    if (day ? key !== day : key < week.from || key > week.to) return false;
    return smaller || (e.impact === "high" && pairsFor(e.currency, data.pairs).length > 0);
  });
  const days = new Map<string, NewsEvent[]>();
  for (const e of shown) days.set(dayKey(e.time), [...(days.get(dayKey(e.time)) ?? []), e]);
  // The feed starts on a Sunday, and older weeks are only there once the app has seen them.
  const first = data.events[0]?.time ?? now;
  const planned = shown.some((e) => e.planned);

  return (
    <section aria-labelledby="calendar-heading" className={ui.card}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="calendar-heading" aria-live="polite" className={`${ui.cardTitle} mr-auto`}>{day ? keyText(day) : "This week"}</h2>
        {day && <button type="button" onClick={onClear} className="min-h-6 text-sm font-semibold text-text underline underline-offset-2 hover:text-entry">Show this week</button>}
        <label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm text-body">
          <input type="checkbox" checked={smaller} onChange={(e) => setSmaller(e.target.checked)} />
          Smaller news too
        </label>
      </div>

      {[...days].map(([key, events]) => (
        <section key={key} aria-label={keyText(key)} className="mt-4">
          {!day && <h3 className="text-sm font-bold text-text">{keyText(key)}{key === dayKey(now) ? " (today)" : ""}</h3>}
          <ul className="mt-2 flex flex-col gap-1.5">
            {events.map((e) => <EventRow key={`${e.time}|${e.currency}|${e.title}`} e={e} data={data} now={now} />)}
          </ul>
        </section>
      ))}
      {days.size === 0 && (
        <p className={`${ui.empty} mt-4`}>
          {!data.events.length ? "No calendar yet."
            : day && day < dayKey(first) ? "The app has no news saved for this day."
            : day && day > week.to ? "No big planned news on this day. The full list appears in the week itself."
            : `No big news for your pairs ${day ? "on this day" : "this week"}.`}
        </p>
      )}
      {planned && <p className={`${ui.cardNote} mt-3`}>Planned date. It can still change, and the forecast appears in the week itself.</p>}

      <p className="mt-4 text-xs leading-relaxed text-muted">
        Times are in your time zone. Calendar and forecasts:{" "}
        <a href="https://www.forexfactory.com/calendar" target="_blank" rel="noopener noreferrer" className={ui.link}>
          Forex Factory<span className="sr-only"> (opens in a new tab)</span>
        </a>
        {data.fetchedAt ? `, updated ${shortTime(data.fetchedAt)}` : ""}. Actual results: official US and UK statistics.
      </p>
    </section>
  );
}

/** What to show for a result that isn't there. */
function missingResult(e: NewsEvent, now: number): string {
  if (e.time > now) return "Not out yet";
  if (!resultSource(e)) return "Not available";
  return now - e.time < 2 * 86400 ? "Coming soon" : "Not available";
}

function Figure({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <span className="block min-w-0">
      <span className="block text-xs text-muted">{label}</span>
      <span className={`block ${strong ? "price text-base font-medium text-text" : "text-sm text-body"}`}>{children}</span>
    </span>
  );
}

function EventRow({ e, data, now }: { e: NewsEvent; data: NewsSnapshot; now: number }) {
  const { what, effect } = explainEvent(e);
  const pairs = pairsFor(e.currency, data.pairs);
  const done = e.time < now;
  const high = e.impact === "high";
  const compared = surprise(e);
  const name = plainTitle(e.title);
  // Speeches and holidays have no numbers.
  const hasFigures = !!(e.forecast || e.previous || e.actual);
  const reactions = pairs.flatMap((p) => {
    const r = data.reactions[reactionKey(p, e.time)];
    return r ? [{ pair: p, r }] : [];
  });
  return (
    <li>
      <details className={`group rounded-lg border-l-4 bg-raised ${high ? "border-impact" : "border-rule-strong"}`}>
        <summary className="cursor-pointer list-none rounded-lg px-3 py-2.5 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-x-3 text-sm">
            {/* Holidays last all day; the feed's time for them means nothing. */}
            <span className="price shrink-0 text-muted">{e.impact === "holiday" ? "All day" : clockText(e.time)}</span>
            <span className="min-w-0 flex-1 font-bold text-text">
              <abbr title={CURRENCY_NAME[e.currency] ?? e.currency} className="no-underline">{e.currency}</abbr> {name}
              <span className="sr-only">, {IMPACT_TEXT[e.impact]} impact{done ? ", past" : ""}</span>
            </span>
            <Chevron />
          </span>
          {hasFigures && (
            <span className="mt-2 grid grid-cols-3 gap-3">
              <Figure label="Actual" strong={!!e.actual}>{e.actual || <span className="text-muted">{missingResult(e, now)}</span>}</Figure>
              <Figure label="Forecast"><span className="price">{e.forecast || "–"}</span></Figure>
              <Figure label="Previous"><span className="price">{e.previous || "–"}</span></Figure>
            </span>
          )}
          {compared && (
            <span className="mt-1.5 block text-xs font-semibold text-body">
              {compared === "same" ? "As forecast" : compared === "higher" ? "Higher than forecast" : "Lower than forecast"}
            </span>
          )}
        </summary>
        <div className="border-t border-rule px-3 py-3 text-sm leading-relaxed text-body">
          <p>{what}</p>
          <p className="mt-1.5">{explainResult(e) ?? effect}</p>
          <p className="mt-1.5 text-muted">
            {pairs.length ? `Can move ${pairs.join(", ")}.` : "Doesn't directly affect your pairs."}
            {name !== e.title && ` Listed elsewhere as "${e.title}".`}
          </p>
          {done && hasFigures && !e.actual && !resultSource(e) && (
            <p className="mt-1.5 text-muted">
              There is no free official source for this result yet.{" "}
              <a href="https://www.forexfactory.com/calendar" target="_blank" rel="noopener noreferrer" className={ui.link}>See it on Forex Factory<span className="sr-only"> (opens in a new tab)</span></a>
            </p>
          )}
          {reactions.length > 0 && <Reactions rows={reactions} />}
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
    <details className={`${ui.card} group mt-4`}>
      <FoldTitle>How news moves price</FoldTitle>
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
    </details>
  );
}
