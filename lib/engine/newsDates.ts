import type { NewsEvent } from "./news";

/**
 * Planned dates of the biggest releases, for the month calendar. The weekly feed only covers the
 * current week, so later weeks come from here. Copied from the official 2027 schedules on
 * 23 Dec 2026: BLS (jobs, CPI), BEA (PCE, GDP), Federal Reserve, ECB, Bank of England and Bank of
 * Japan. Update it every December, when the next year's schedules are out. The Fed's October 2027
 * meeting is left out: it is a strategy meeting without a rate decision.
 */

interface Plan {
  currency: string;
  title: string;
  zone: string;
  /** Local release time. */
  at: string;
  /** Month-day, in `year`. */
  days: string;
}

const NY = "America/New_York";
const PLANS: Record<number, Plan[]> = {
  2027: [
    { currency: "USD", title: "Non-Farm Employment Change", zone: NY, at: "08:30", days: "01-08 02-05 03-05 04-02 05-07 06-04 07-02 08-06 09-03 10-08 11-05 12-03" },
    { currency: "USD", title: "Core CPI m/m", zone: NY, at: "08:30", days: "01-13 02-11 03-10 04-13 05-12 06-10 07-14 08-11 09-14 10-14 11-10 12-10" },
    { currency: "USD", title: "Core PCE Price Index m/m", zone: NY, at: "08:30", days: "01-28 02-25 03-31 04-29 05-27 06-25 07-29 08-25 09-30 10-28 11-24 12-22" },
    { currency: "USD", title: "Advance GDP q/q", zone: NY, at: "08:30", days: "01-28 04-29 07-29 10-28" },
    { currency: "USD", title: "Federal Funds Rate", zone: NY, at: "14:00", days: "01-27 03-17 04-28 06-09 07-28 09-15 11-17" },
    { currency: "EUR", title: "Main Refinancing Rate", zone: "Europe/Berlin", at: "14:15", days: "02-04 03-18 04-29 06-10 07-22 09-09 10-28 12-16" },
    { currency: "GBP", title: "Official Bank Rate", zone: "Europe/London", at: "12:00", days: "02-04 03-18 04-29 06-17 07-29 09-16 11-04 12-16" },
    // The Bank of Japan has no fixed time; it is usually around noon.
    { currency: "JPY", title: "BOJ Policy Rate", zone: "Asia/Tokyo", at: "12:00", days: "01-22 03-18 04-28 06-11 07-22 09-22 10-29 12-17" },
  ],
};

/** Unix sec of a local date and time, with that day's daylight saving. */
export function zonedTime(date: string, at: string, zone: string): number {
  const utc = Date.parse(`${date}T${at}:00Z`);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(utc)).map((x) => [x.type, x.value]),
  );
  const shown = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  return (utc - (shown - utc)) / 1000;
}

/** Planned big releases, oldest first. */
export const PLANNED: NewsEvent[] = Object.entries(PLANS)
  .flatMap(([year, plans]) =>
    plans.flatMap((p) =>
      p.days.split(" ").map((d) => ({
        time: zonedTime(`${year}-${d}`, p.at, p.zone), currency: p.currency, title: p.title, impact: "high" as const, forecast: "", previous: "", planned: true,
      })),
    ),
  )
  .sort((a, b) => a.time - b.time);

/** The feed's events, then planned ones for the weeks it doesn't cover. `until`: end of the week it covers. */
export const withPlanned = (events: NewsEvent[], until: number): NewsEvent[] => [...events, ...PLANNED.filter((e) => e.time >= until)];
