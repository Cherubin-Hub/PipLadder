"use client";

import Link from "next/link";
import { eventsFor, newsNear, type Impact, type NewsEvent } from "@/lib/engine/news";
import { plainTitle } from "@/lib/engine/newsGuide";
import type { Signal } from "@/lib/engine/schema";
import { shortTime, useNews, whenText } from "@/lib/client/news";

export const IMPACT_TEXT: Record<Impact, string> = { high: "High", medium: "Medium", low: "Low", holiday: "Holiday" };

/** Three bars, filled by impact. Always shown with the word, so it never depends on the picture alone. */
export function ImpactBars({ impact, className = "" }: { impact: Impact; className?: string }) {
  const n = { high: 3, medium: 2, low: 1, holiday: 0 }[impact];
  return (
    <svg viewBox="0 0 14 12" aria-hidden="true" className={`h-3 w-3.5 shrink-0 fill-current ${className}`}>
      {[0, 1, 2].map((i) => <rect key={i} x={i * 5} y={8 - i * 4} width="4" height={4 + i * 4} rx="1" opacity={i < n ? 1 : 0.25} />)}
    </svg>
  );
}

const nameOf = (e: NewsEvent) => `${e.currency} ${plainTitle(e.title)}`;

/** One line on the dashboard: the next high-impact event for the selected pair. */
export function NewsLine({ pair }: { pair: string }) {
  const { data, error, now } = useNews();
  // Without a calendar there is nothing useful to say here; the News page explains the problem.
  if (!data ? error : !data.current) return null;
  const next = data ? eventsFor(pair, data.events, now, Infinity)[0] : undefined;
  return (
    <p className="flex items-start gap-2 px-3 pb-3 text-sm leading-6 text-muted sm:px-5">
      <ImpactBars impact="high" className="mt-1.5" />
      <span>
        {!data ? (
          "Checking the news calendar…"
        ) : next ? (
          <>Next big news for {pair}: <span className="font-semibold text-text">{nameOf(next)}</span>, {whenText(next.time, now)} ({shortTime(next.time)}).</>
        ) : (
          `No more big news for ${pair} this week.`
        )}{" "}
        <Link href="/news" className="whitespace-nowrap font-semibold text-text underline underline-offset-2 hover:text-entry">All news</Link>
      </span>
    </p>
  );
}

/** On an active signal: high-impact news that is close. News says when price may jump, not which way. */
export function SignalNews({ signal }: { signal: Signal }) {
  const { data, now } = useNews();
  const near = data && newsNear(signal, data.events, now);
  if (!near) return null;
  const { event: e, more } = near;
  const past = e.time < now;
  const waiting = signal.status === "pending";
  return (
    <div className="mt-2 flex items-start gap-2.5 rounded-lg border border-rule-strong bg-raised px-3.5 py-3 text-sm text-body">
      <ImpactBars impact="high" className="mt-1 text-text" />
      <p>
        <span className="font-bold text-text">
          {nameOf(e)} {past ? "came out" : "is due"} {whenText(e.time, now)}
        </span>
        {past ? "." : waiting ? ", before this order expires." : ", while this trade may still be open."}
        {more > 0 && ` ${more} more after it.`} Price can jump either way, and a stop may fill at a worse price.
      </p>
    </div>
  );
}
