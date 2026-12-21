import type { SessionName } from "./schema";

const LOCAL_HOUR_FMTS = new Map<string, Intl.DateTimeFormat>();
const NY_OFFSET_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" });
const NY_YMD_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

/** Local hour (fractional) of a UTC instant in an IANA timezone. DST-aware via Intl. */
function localHour(d: Date, timeZone: string): number {
  let fmt = LOCAL_HOUR_FMTS.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    LOCAL_HOUR_FMTS.set(timeZone, fmt);
  }
  const parts = fmt.formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h + m / 60;
}

export interface SessionInfo {
  asia: boolean;
  london: boolean;
  newyork: boolean;
  overlap: boolean;
  label: string;
}

/**
 * London 07:00–16:00 Europe/London, New York 08:00–17:00 America/New_York,
 * Asia (Tokyo) 09:00–18:00 Asia/Tokyo. Overlap = London ∩ New York.
 */
export function sessionAt(unixSec: number): SessionInfo {
  const d = new Date(unixSec * 1000);
  const lh = localHour(d, "Europe/London");
  const nh = localHour(d, "America/New_York");
  const th = localHour(d, "Asia/Tokyo");
  const london = lh >= 7 && lh < 16;
  const newyork = nh >= 8 && nh < 17;
  const asia = th >= 9 && th < 18;
  const overlap = london && newyork;
  const label = overlap
    ? "london-ny-overlap"
    : london
      ? "london"
      : newyork
        ? "newyork"
        : asia
          ? "asia"
          : "off-session";
  return { asia, london, newyork, overlap, label };
}

export function sessionAllowed(info: SessionInfo, allowed: SessionName[]): boolean {
  return allowed.some((s) => info[s]);
}

/** Forex weekend: Friday 21:00 UTC → Sunday 21:00 UTC. */
export function isWeekend(unixSec: number): boolean {
  const d = new Date(unixSec * 1000);
  const day = d.getUTCDay(); // 0 Sun .. 6 Sat
  const h = d.getUTCHours();
  if (day === 6) return true;
  if (day === 5 && h >= 21) return true;
  if (day === 0 && h < 21) return true;
  return false;
}

/** Minutes America/New_York is ahead of UTC at an instant (e.g. -300 in winter). */
function nyOffsetMinutes(ms: number): number {
  const name = NY_OFFSET_FMT
    .formatToParts(new Date(ms))
    .find((p) => p.type === "timeZoneName")?.value ?? "GMT-5";
  const m = name.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!m) return -300;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/**
 * The next New York close (17:00 America/New_York, the forex day boundary) strictly after
 * `unixSec`. DST-aware: 22:00 UTC in winter, 21:00 UTC in summer.
 */
export function nyCloseAfter(unixSec: number): number {
  const ymd = NY_YMD_FMT
    .format(new Date(unixSec * 1000))
    .split("-")
    .map(Number);
  for (let add = 0; add < 3; add++) {
    const noonUtc = Date.UTC(ymd[0], ymd[1] - 1, ymd[2] + add, 17);
    const close = Date.UTC(ymd[0], ymd[1] - 1, ymd[2] + add, 17) - nyOffsetMinutes(noonUtc) * 60_000;
    if (close / 1000 > unixSec) return close / 1000;
  }
  throw new Error("unreachable");
}
