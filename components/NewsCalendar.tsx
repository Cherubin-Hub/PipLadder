"use client";

import { useState } from "react";
import type { NewsEvent } from "@/lib/engine/news";
import { plainTitle } from "@/lib/engine/newsGuide";
import { instrument } from "@/lib/engine/pips";
import { dayKey, keyText } from "@/lib/client/news";
import { ui } from "@/lib/client/ui";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface Props {
  events: NewsEvent[];
  pairs: string[];
  now: number;
  selected: string | null;
  onSelect(day: string | null): void;
}

/** A month at a glance. Red days have high-impact news for one of the watched pairs. */
export function NewsCalendar({ events, pairs, now, selected, onSelect }: Props) {
  const [offset, setOffset] = useState(0);
  const today = new Date(now * 1000);
  const first = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array<null>(first.getDay()).fill(null),
    ...Array.from({ length: count }, (_, i) => dayKey(new Date(first.getFullYear(), first.getMonth(), i + 1, 12).getTime() / 1000)),
  ];
  while (cells.length % 7) cells.push(null);

  const big = new Map<string, string[]>();
  for (const e of events) {
    if (e.impact !== "high" || !pairs.some((p) => instrument(p).newsCurrencies.includes(e.currency))) continue;
    const key = dayKey(e.time);
    big.set(key, [...(big.get(key) ?? []), `${e.currency} ${plainTitle(e.title)}`]);
  }
  // Weeks from before the app first saved the calendar are unknown, not quiet.
  const known = events.length ? dayKey(events[0].time) : dayKey(now);
  const month = first.toLocaleDateString([], { month: "long", year: "numeric" });
  const arrow = "flex h-9 w-9 items-center justify-center rounded-full border border-rule-strong text-body hover:border-muted hover:text-text disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <section aria-labelledby="month-heading" className={ui.card}>
      <div className="flex items-center gap-2">
        <h2 id="month-heading" aria-live="polite" className={`${ui.cardTitle} mr-auto`}>{month}</h2>
        <button type="button" aria-label="Previous month" disabled={offset <= -2} onClick={() => setOffset(offset - 1)} className={arrow}>
          <svg viewBox="0 0 6 10" aria-hidden="true" className="h-2.5 w-1.5 fill-none stroke-current" strokeWidth="1.5"><path d="M5 1 1 5l4 4" /></svg>
        </button>
        <button type="button" aria-label="Next month" disabled={offset >= 12} onClick={() => setOffset(offset + 1)} className={arrow}>
          <svg viewBox="0 0 6 10" aria-hidden="true" className="h-2.5 w-1.5 fill-none stroke-current" strokeWidth="1.5"><path d="m1 1 4 4-4 4" /></svg>
        </button>
      </div>

      <table aria-labelledby="month-heading" className="mt-3 w-full table-fixed border-separate border-spacing-1 text-center text-sm">
        <thead>
          <tr>{WEEKDAYS.map((d) => <th key={d} scope="col" className="pb-1 text-xs font-semibold text-muted"><abbr title={d} className="no-underline">{d.slice(0, 2)}</abbr></th>)}</tr>
        </thead>
        <tbody>
          {Array.from({ length: cells.length / 7 }, (_, w) => (
            <tr key={w}>
              {cells.slice(w * 7, w * 7 + 7).map((key, i) => {
                if (!key) return <td key={i} />;
                const news = big.get(key);
                const isToday = key === dayKey(now);
                return (
                  <td key={i} className="p-0">
                    <button
                      type="button"
                      onClick={() => onSelect(key === selected ? null : key)}
                      aria-pressed={key === selected}
                      aria-current={isToday ? "date" : undefined}
                      aria-label={`${keyText(key)}${isToday ? ", today" : ""}. ${news ? `Big news: ${news.join(", ")}` : key < known ? "No news saved for this day" : "No big news"}`}
                      title={news?.join("\n")}
                      className={`h-10 w-full rounded-md font-semibold ${news ? "bg-impact font-extrabold text-ink hover:bg-impact/85" : `${key < known ? "text-muted" : "text-body"} hover:bg-raised`} ${key === selected ? "outline-2 outline-offset-1 outline-text" : ""} ${isToday ? "underline decoration-2 underline-offset-4" : ""}`}
                    >
                      {Number(key.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <p className="mt-3 flex items-center gap-2 text-xs text-body">
        <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-sm bg-impact" />
        Big news for your pairs. Pick a day to see it.
      </p>
      <p className={ui.cardNote}>
        After this week, red days are the planned US jobs, inflation and GDP reports, and US, ECB, UK and Japan interest rate decisions.
      </p>
    </section>
  );
}
