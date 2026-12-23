import { aggregate, trendBias, type Bias } from "../dayplan";
import { swings, type Swing } from "../indicators";
import { LiquiditySweepParams } from "../schema";
import { nyCloseAfter, sessionAt } from "../sessions";
import { TF_SECONDS, type Candle, type Timeframe } from "../types";
import type { Strategy } from "./index";

type PoolKind = "pw" | "pd" | "eq" | "asia" | "london" | "newyork" | "swing";

interface Pool {
  kind: PoolKind;
  side: "high" | "low";
  price: number;
  /** First bar index eligible to sweep this pool (strictly after confirmation/close). */
  activeFrom: number;
}

const POOL_PRIORITY: Record<PoolKind, number> = { pw: 5, pd: 4, eq: 3, asia: 2, london: 2, newyork: 2, swing: 1 };

const POOL_LABEL: Record<PoolKind, string> = {
  pw: "previous week",
  pd: "previous day",
  eq: "equal highs/lows",
  asia: "Asian range",
  london: "London session",
  newyork: "New York session",
  swing: "swing",
};

const NY_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});
const LD_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "2-digit",
  hourCycle: "h23",
});
const DOW_MAP: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function forexWeekKey(dayCloseUnix: number): string {
  const parts = NY_FMT.formatToParts(new Date(dayCloseUnix * 1000));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const dow = DOW_MAP[get("weekday")] ?? 0;
  const daysToFri = dow === 0 ? 5 : dow === 6 ? 6 : 5 - dow;
  return new Date(Date.UTC(Number(get("year")), Number(get("month")) - 1, Number(get("day")) + daysToFri))
    .toISOString()
    .slice(0, 10);
}

/** Asian range window: 00:00 UTC until London opens (07:00 Europe/London), complete before London starts. */
function isAsiaRangeBar(barOpen: number): boolean {
  const utcH = new Date(barOpen * 1000).getUTCHours();
  const ldH = Number(LD_FMT.formatToParts(new Date(barOpen * 1000)).find((p) => p.type === "hour")?.value ?? 0);
  return utcH >= 0 && ldH < 7;
}

const SESSION_BITS = new Map<number, number>();
/** 1 = London open, 2 = New York open. Cached: the timezone lookup is slow and repeats for every bar. */
function sessionBits(barOpen: number): number {
  let bits = SESSION_BITS.get(barOpen);
  if (bits === undefined) {
    const s = sessionAt(barOpen);
    bits = (s.london ? 1 : 0) | (s.newyork ? 2 : 0);
    if (SESSION_BITS.size > 200_000) SESSION_BITS.clear();
    SESSION_BITS.set(barOpen, bits);
  }
  return bits;
}

/** High and low of the latest session that had finished before the last bar opened. */
function lastSessionRange(c: Candle[], bit: number, tfSec: number): { high: number; low: number; endIdx: number } | null {
  let k = c.length - 1;
  while (k >= 0 && sessionBits(c[k].time) & bit) k--; // a session still running doesn't count
  while (k >= 0 && !(sessionBits(c[k].time) & bit)) k--;
  if (k < 0) return null;
  const endIdx = k;
  let high = -Infinity;
  let low = Infinity;
  for (; k >= 0 && sessionBits(c[k].time) & bit && c[endIdx].time - c[k].time < 12 * 3600; k--) {
    high = Math.max(high, c[k].high);
    low = Math.min(low, c[k].low);
  }
  // Skip holidays and data gaps: at least half of the session must be there.
  return (endIdx - k) * tfSec >= 4 * 3600 ? { high, low, endIdx } : null;
}

/** Higher-timeframe bucket size in seconds for EMA trend bias, or null to read `c` directly (1day). */
function htfBucketSec(tf: Timeframe): number | null {
  switch (tf) {
    case "1min":
    case "5min":
      return 900;
    case "15min":
      return 3600;
    case "30min":
    case "1h":
      return 14400;
    case "4h":
      return 86400;
    case "1day":
      return null;
  }
}

interface CalendarState {
  pdh: number | null;
  pdl: number | null;
  pdStartIdx: number;
  pwh: number | null;
  pwl: number | null;
  pwStartIdx: number;
  asiaH: number | null;
  asiaL: number | null;
  asiaEndIdx: number | null;
}

/** Strictly causal calendar levels at the last bar `c.length - 1`: scans backwards and stops once needed completed periods are found. */
function calendarAtLast(c: Candle[], tfSec: number, needPd: boolean, needPw: boolean, needAsia: boolean): CalendarState {
  const out: CalendarState = {
    pdh: null,
    pdl: null,
    pdStartIdx: 0,
    pwh: null,
    pwl: null,
    pwStartIdx: 0,
    asiaH: null,
    asiaL: null,
    asiaEndIdx: null,
  };
  if (!c.length) return out;

  const minAsiaBars = tfSec <= 900 ? 16 : 4;
  const minDayBars = tfSec <= 900 ? 48 : tfSec <= 3600 ? 12 : 3;

  // Group backwards by forex day (17:00 NY close). Stops as soon as current day + valid prev day (and prev week if needed) are done.
  let curDayClose = -1;
  let curDayPrevClose = -1; // close of the day immediately before curDayClose (DST-safe lower bound)
  let dayEndIdx = c.length - 1;
  let dayH = -Infinity;
  let dayL = Infinity;
  let dayCount = 0;

  let isToday = true;
  let foundPd = !(needPd && tfSec < 86400);

  let todayWeek = "";
  let prevWeekKey = "";
  let prevWeekH = -Infinity;
  let prevWeekL = Infinity;
  let prevWeekDays = 0;
  let foundPw = !needPw;

  const flushDay = (startIdx: number, endIdx: number, dk: number, h: number, l: number, count: number): boolean => {
    if (isToday) {
      out.pdStartIdx = startIdx;
      if (needAsia && tfSec <= 3600) {
        let aH = -Infinity;
        let aL = Infinity;
        let aCount = 0;
        let aDone = false;
        let aEnd: number | null = null;
        for (let k = startIdx; k <= endIdx; k++) {
          const inAsia = isAsiaRangeBar(c[k].time);
          if (inAsia && !aDone) {
            aH = Math.max(aH, c[k].high);
            aL = Math.min(aL, c[k].low);
            aCount++;
          } else if (!inAsia && !aDone && aCount > 0) {
            aDone = true;
            aEnd = k - 1;
          }
        }
        if (aDone && aCount >= minAsiaBars && aEnd !== null) {
          out.asiaH = aH;
          out.asiaL = aL;
          out.asiaEndIdx = aEnd;
        }
      }
      if (needPw) {
        todayWeek = forexWeekKey(dk);
        out.pwStartIdx = startIdx;
      }
      isToday = false;
    } else {
      if (!foundPd && count >= minDayBars) {
        out.pdh = h;
        out.pdl = l;
        foundPd = true;
      }
      if (needPw) {
        const wk = forexWeekKey(dk);
        if (wk === todayWeek) {
          out.pwStartIdx = startIdx;
        } else if (!foundPw) {
          if (prevWeekKey === "") {
            prevWeekKey = wk;
            prevWeekH = h;
            prevWeekL = l;
            prevWeekDays = 1;
          } else if (wk === prevWeekKey) {
            prevWeekH = Math.max(prevWeekH, h);
            prevWeekL = Math.min(prevWeekL, l);
            prevWeekDays++;
          } else {
            // Moved past prevWeekKey into an even earlier week: finalize if valid, otherwise try this earlier week.
            if (prevWeekDays >= 3) {
              out.pwh = prevWeekH;
              out.pwl = prevWeekL;
              foundPw = true;
            } else {
              prevWeekKey = wk;
              prevWeekH = h;
              prevWeekL = l;
              prevWeekDays = 1;
            }
          }
        }
      }
    }
    return foundPd && foundPw;
  };

  for (let i = c.length - 1; i >= 0; i--) {
    const t = c[i].time + tfSec - 1;
    let dk: number;
    if (curDayClose !== -1 && t < curDayClose && t >= curDayPrevClose) {
      dk = curDayClose;
    } else {
      dk = nyCloseAfter(t);
    }

    if (curDayClose === -1) {
      curDayClose = dk;
      // Exact close of the previous calendar day is at most 26h before dk; compute it once per day for O(1) fast path.
      curDayPrevClose = nyCloseAfter(dk - 26 * 3600);
      if (curDayPrevClose >= curDayClose) curDayPrevClose = curDayClose - 86400;
      dayEndIdx = i;
    } else if (dk !== curDayClose) {
      const done = flushDay(i + 1, dayEndIdx, curDayClose, dayH, dayL, dayCount);
      if (done) return out;
      curDayClose = dk;
      curDayPrevClose = nyCloseAfter(dk - 26 * 3600);
      if (curDayPrevClose >= curDayClose) curDayPrevClose = curDayClose - 86400;
      dayEndIdx = i;
      dayH = -Infinity;
      dayL = Infinity;
      dayCount = 0;
    }

    dayH = Math.max(dayH, c[i].high);
    dayL = Math.min(dayL, c[i].low);
    dayCount++;
  }

  flushDay(0, dayEndIdx, curDayClose, dayH, dayL, dayCount);
  if (needPw && !foundPw && prevWeekDays >= 3) {
    out.pwh = prevWeekH;
    out.pwl = prevWeekL;
  }
  return out;
}

function buildPools(
  c: Candle[],
  i: number,
  atrSeries: number[],
  tfSec: number,
  p: LiquiditySweepParams,
): Pool[] {
  const pools: Pool[] = [];

  if (p.usePd || p.usePw || p.useAsia) {
    const cal = calendarAtLast(c, tfSec, p.usePd, p.usePw, p.useAsia);
    if (p.usePd && tfSec < 86400 && cal.pdh !== null && cal.pdl !== null) {
      pools.push({ kind: "pd", side: "high", price: cal.pdh, activeFrom: cal.pdStartIdx });
      pools.push({ kind: "pd", side: "low", price: cal.pdl, activeFrom: cal.pdStartIdx });
    }
    if (p.usePw && cal.pwh !== null && cal.pwl !== null) {
      pools.push({ kind: "pw", side: "high", price: cal.pwh, activeFrom: cal.pwStartIdx });
      pools.push({ kind: "pw", side: "low", price: cal.pwl, activeFrom: cal.pwStartIdx });
    }
    if (p.useAsia && tfSec <= 3600 && cal.asiaH !== null && cal.asiaL !== null && cal.asiaEndIdx !== null) {
      pools.push({ kind: "asia", side: "high", price: cal.asiaH, activeFrom: cal.asiaEndIdx + 1 });
      pools.push({ kind: "asia", side: "low", price: cal.asiaL, activeFrom: cal.asiaEndIdx + 1 });
    }
  }

  if (p.useSessions && tfSec <= 3600) {
    for (const [kind, bit] of [["london", 1], ["newyork", 2]] as const) {
      const r = lastSessionRange(c, bit, tfSec);
      if (!r) continue;
      pools.push({ kind, side: "high", price: r.high, activeFrom: r.endIdx + 1 });
      pools.push({ kind, side: "low", price: r.low, activeFrom: r.endIdx + 1 });
    }
  }

  if (p.useSwing || p.useEq) {
    const startIdx = Math.max(0, i - p.swingLookback);
    // Pass c.slice(0, i) so swings are strictly confirmed before the trigger bar.
    const recentSw = swings(c.slice(0, i), p.swingStrength).filter((s) => s.index >= startIdx && s.index + p.swingStrength < i);
    const eqUsed = new Set<number>();

    if (p.useEq) {
      for (const side of ["high", "low"] as const) {
        const list: Swing[] = recentSw.filter((s) => s.kind === side);
        for (let a = 0; a < list.length; a++) {
          const cluster = [list[a]];
          let cMin = list[a].price;
          let cMax = list[a].price;
          for (let b = a + 1; b < list.length; b++) {
            const price = list[b].price;
            const refAtr = Number.isFinite(atrSeries[list[b].index]) ? atrSeries[list[b].index] : atrSeries[i];
            const tol = p.eqTolAtr * refAtr;
            const nextMin = Math.min(cMin, price);
            const nextMax = Math.max(cMax, price);
            // Full-cluster span check avoids chaining drift across progressively rising/falling pivots.
            if (nextMax - nextMin <= tol && list[b].index - list[a].index >= p.swingStrength * 2) {
              cluster.push(list[b]);
              cMin = nextMin;
              cMax = nextMax;
            }
          }
          if (cluster.length >= 2) {
            const lastSw = cluster[cluster.length - 1];
            pools.push({
              kind: "eq",
              side,
              price: side === "high" ? cMax : cMin,
              activeFrom: lastSw.index + p.swingStrength + 1,
            });
            for (const sw of cluster) eqUsed.add(sw.index);
          }
        }
      }
    }

    if (p.useSwing) {
      for (const s of recentSw) {
        if (eqUsed.has(s.index)) continue;
        pools.push({
          kind: "swing",
          side: s.kind,
          price: s.price,
          activeFrom: s.index + p.swingStrength + 1,
        });
      }
    }
  }

  return pools;
}

interface Sweep {
  pool: Pool;
  dir: "BUY" | "SELL";
  /** Furthest price reached beyond the level. */
  extreme: number;
  sweepStart: number;
  breachAtr: number;
  wickPct: number;
}

/** The sweep confirmed by the last bar of `c` (it closed back inside the level), if any. */
function findSweep(c: Candle[], atrSeries: number[], tfSec: number, p: LiquiditySweepParams): Sweep | null {
  const i = c.length - 1;
  const a = atrSeries[i];
  if (!Number.isFinite(a) || a <= 0) return null;
  const bar = c[i];

  const pools = buildPools(c, i, atrSeries, tfSec, p);
  if (!pools.length) return null;

  const hits: Sweep[] = [];

  for (const pool of pools) {
    const isHigh = pool.side === "high";
    // Trigger bar must close back inside the pool level.
    if (isHigh ? bar.close >= pool.price : bar.close <= pool.price) continue;

    const earliestJ = Math.max(pool.activeFrom, i - p.reclaimBars + 1);
    if (earliestJ > i) continue;

    // Earliest bar in [earliestJ, i] that pierced the level with no prior reclaim close.
    let sweepStart = -1;
    for (let j = earliestJ; j <= i; j++) {
      const pierced = isHigh ? c[j].high > pool.price : c[j].low < pool.price;
      if (!pierced) continue;
      let alreadyReclaimed = false;
      for (let k = j; k < i; k++) {
        if (isHigh ? c[k].close < pool.price : c[k].close > pool.price) {
          alreadyReclaimed = true;
          break;
        }
      }
      if (!alreadyReclaimed) {
        sweepStart = j;
        break;
      }
    }
    if (sweepStart === -1) continue;

    // Pool must be completely untouched before sweepStart (ensures each pool fires once).
    let fresh = true;
    for (let k = pool.activeFrom; k < sweepStart; k++) {
      if (isHigh ? c[k].high > pool.price : c[k].low < pool.price) {
        fresh = false;
        break;
      }
    }
    if (!fresh) continue;

    let extreme = isHigh ? -Infinity : Infinity;
    for (let k = sweepStart; k <= i; k++) {
      extreme = isHigh ? Math.max(extreme, c[k].high) : Math.min(extreme, c[k].low);
    }
    const breachAtr = (isHigh ? extreme - pool.price : pool.price - extreme) / a;
    if (breachAtr > p.maxBreachAtr) continue;

    const wb = c[sweepStart];
    const range = wb.high - wb.low;
    const rejWick = isHigh ? wb.high - Math.max(wb.open, wb.close) : Math.min(wb.open, wb.close) - wb.low;
    const wickPct = range > 0 ? rejWick / range : 0;

    hits.push({ pool, dir: isHigh ? "SELL" : "BUY", extreme, sweepStart, breachAtr, wickPct });
  }

  if (!hits.length) return null;
  // Conflicting buy and sell sweeps on the same candle: skip.
  if (hits.some((h) => h.dir !== hits[0].dir)) return null;
  hits.sort((x, y) => POOL_PRIORITY[y.pool.kind] - POOL_PRIORITY[x.pool.kind] || y.breachAtr - x.breachAtr);
  return hits[0];
}

/** How far before the sweep window to look for the swing that has to break. */
const PIVOT_LOOKBACK = 60;

interface StructureBreak {
  sweep: Sweep;
  sweepIdx: number;
  /** The swing price whose break confirmed the reversal. */
  level: number;
  /** Furthest price of the move away from the sweep (0% of the retracement). */
  legEnd: number;
  /** Largest candle body in the move, ×ATR. */
  displacementAtr: number;
}

/**
 * A sweep within the last `breakBars` bars whose reversal the last bar of `c` confirms: the
 * first close beyond the latest swing on the other side that was already confirmed when the
 * sweep closed. The sweep is dropped if price first trades past its extreme (the idea is
 * invalid), if the window runs out, or if no candle in the move is strong enough. Each sweep
 * can confirm on one bar only, so this gives the same answer whenever it is evaluated.
 */
function findStructureBreak(c: Candle[], atrSeries: number[], tfSec: number, p: LiquiditySweepParams): StructureBreak | null {
  const i = c.length - 1;
  const a = atrSeries[i];
  const bar = c[i];
  const firstSweep = Math.max(1, i - p.breakBars);
  const from = Math.max(0, firstSweep - PIVOT_LOOKBACK);
  const pivots = swings(c.slice(from), p.breakSwing).map((s) => ({ ...s, index: s.index + from }));
  const found: StructureBreak[] = [];

  for (let s = firstSweep; s < i; s++) {
    for (const dir of ["SELL", "BUY"] as const) {
      const sell = dir === "SELL";
      const beyond = (price: number, level: number) => (sell ? price < level : price > level);
      const pivot = pivots.findLast((x) => x.kind === (sell ? "low" : "high") && x.index + p.breakSwing <= s && beyond(x.price, c[s].close));
      if (!pivot || !beyond(bar.close, pivot.price)) continue;

      // Cheap checks first: this must be the first break, and the move must be strong enough.
      let broken = false;
      let body = 0;
      let legEnd = sell ? Infinity : -Infinity;
      for (let k = s; k <= i; k++) {
        if (k > s && k < i && beyond(c[k].close, pivot.price)) broken = true;
        body = Math.max(body, sell ? c[k].open - c[k].close : c[k].close - c[k].open);
        legEnd = sell ? Math.min(legEnd, c[k].low) : Math.max(legEnd, c[k].high);
      }
      if (broken || body < p.minDisplacementAtr * a) continue;

      const sweep = findSweep(c.slice(0, s + 1), atrSeries, tfSec, p);
      if (!sweep || sweep.dir !== dir) continue;
      let invalid = false;
      for (let k = s + 1; k <= i; k++) if (sell ? c[k].high > sweep.extreme : c[k].low < sweep.extreme) invalid = true;
      if (invalid) continue;
      found.push({ sweep, sweepIdx: s, level: pivot.price, legEnd, displacementAtr: body / a });
    }
  }
  if (!found.length || found.some((x) => x.sweep.dir !== found[0].sweep.dir)) return null;
  // Several sweeps can share one break: the oldest one has the furthest extreme, so the stop covers them all.
  return found[0];
}

export const liquiditySweep: Strategy<LiquiditySweepParams> = {
  id: "liquidity-sweep",
  name: "Liquidity Sweep",
  summary: "Price pokes past a level where stops collect and closes back inside. Optionally waits for a break of structure, then enters on the 50% pullback.",
  params: LiquiditySweepParams,
  fields: [
    { key: "usePd", label: "Previous day high/low (PDH/PDL)", type: "boolean" },
    { key: "usePw", label: "Previous week high/low (PWH/PWL)", type: "boolean" },
    { key: "useAsia", label: "Asian range high/low", type: "boolean", help: "Intraday only (1h or faster)" },
    { key: "useSessions", label: "London and New York session high/low", type: "boolean", help: "Intraday only (1h or faster)" },
    { key: "useEq", label: "Equal highs/lows (EQH/EQL)", type: "boolean" },
    { key: "useSwing", label: "Swing highs/lows", type: "boolean" },
    { key: "reclaimBars", label: "Reclaim window (bars)", type: "int", min: 1, max: 3, help: "1 = wick and close back inside on the same candle" },
    { key: "maxBreachAtr", label: "Max sweep depth (×ATR)", type: "number", min: 0.1, max: 5, step: 0.1, help: "Deeper pushes count as breakouts, not sweeps" },
    { key: "swingStrength", label: "Swing strength", type: "int", min: 2, max: 10, help: "Bars on each side of a fractal", visibleWhenAny: ["useSwing", "useEq"] },
    { key: "swingLookback", label: "Swing lookback (bars)", type: "int", min: 20, max: 200, visibleWhenAny: ["useSwing", "useEq"] },
    { key: "eqTolAtr", label: "Equal-level tolerance (×ATR)", type: "number", min: 0.05, max: 1, step: 0.05, visibleWhenAny: ["useEq"] },
    { key: "useStructureBreak", label: "Wait for a structure break", type: "boolean", help: "After the sweep, wait for a close beyond the nearest swing on the other side" },
    { key: "breakBars", label: "Structure break window (bars)", type: "int", min: 1, max: 48, help: "Drop the sweep if structure has not broken by then", visibleWhenAny: ["useStructureBreak"] },
    { key: "breakSwing", label: "Structure swing strength", type: "int", min: 1, max: 5, help: "Bars on each side of the swing that must break", visibleWhenAny: ["useStructureBreak"] },
    { key: "minDisplacementAtr", label: "Min strong candle (×ATR)", type: "number", min: 0, max: 5, step: 0.1, help: "Largest candle body in the move; 0 = off", visibleWhenAny: ["useStructureBreak"] },
    { key: "useTrendFilter", label: "Higher-timeframe EMA trend filter", type: "boolean" },
    { key: "biasFast", label: "Trend fast EMA", type: "int", min: 5, max: 50, help: "On aggregated higher-timeframe bars (daily for 4h)", visibleWhenAny: ["useTrendFilter"] },
    { key: "biasSlow", label: "Trend slow EMA", type: "int", min: 10, max: 60, help: "Must be longer than fast EMA", visibleWhenAny: ["useTrendFilter"] },
    { key: "useFibLimit", label: "50% Fib limit entry", type: "boolean", help: "Place a pending limit at the 50% pullback instead of entering at the close" },
    { key: "limitExpiryBars", label: "Limit expiry (bars)", type: "int", min: 1, max: 48, help: "Cancel an unfilled 50% limit order after this many bars", visibleWhenAny: ["useFibLimit"] },
    { key: "useConfirm15m", label: "15-minute entry confirmation", type: "boolean", help: "30min and 1h charts: enter only after a 15-minute candle rejects the 50% level", visibleWhenAny: ["useFibLimit"] },
  ],
  warmup: (p) =>
    Math.max(p.useSwing || p.useEq ? p.swingLookback + p.swingStrength * 2 + 5 : 40, p.useTrendFilter ? 100 : 0) +
    (p.useStructureBreak ? p.breakBars : 0),

  evaluate(c, ctx, p) {
    if (p.useTrendFilter && p.biasFast >= p.biasSlow) return null;
    if (!(p.usePd || p.usePw || p.useAsia || p.useSessions || p.useEq || p.useSwing)) return null;

    const i = c.length - 1;
    if (i < this.warmup(p)) return null;
    const a = ctx.atr[i];
    if (!Number.isFinite(a) || a <= 0) return null;

    const tf: Timeframe = ctx.timeframe ?? "1h";
    const tfSec = TF_SECONDS[tf];
    const bar = c[i];

    const brk = p.useStructureBreak ? findStructureBreak(c, ctx.atr, tfSec, p) : null;
    const best = p.useStructureBreak ? brk?.sweep : findSweep(c, ctx.atr, tfSec, p);
    if (!best) return null;
    const sweepIdx = brk?.sweepIdx ?? i;

    let bias: Bias = "range";
    if (p.useTrendFilter) {
      const bucket = htfBucketSec(tf);
      const htfBars = bucket ? aggregate(c, bucket, tfSec) : c;
      bias = trendBias(htfBars, p.biasFast, p.biasSlow);
      if (bias !== (best.dir === "BUY" ? "up" : "down")) return null;
    }

    const buy = best.dir === "BUY";
    // 50% of the whole move from the sweep extreme when structure broke, else of the last closed candle.
    const mid = brk ? (best.extreme + brk.legEnd) / 2 : (bar.high + bar.low) / 2;
    const entry = p.useFibLimit ? mid : bar.close;
    // Skip when the candle closed on the wrong side of the 50% level (no valid pullback limit).
    if (p.useFibLimit && (buy ? entry >= bar.close : entry <= bar.close)) return null;

    const confirm = p.useFibLimit && p.useConfirm15m && (tf === "30min" || tf === "1h");
    const poolName = POOL_LABEL[best.pool.kind];
    const barsTaken = sweepIdx - best.sweepStart + 1;
    const poolBonus = best.pool.kind === "pd" || best.pool.kind === "pw" ? 0.14 : best.pool.kind === "eq" ? 0.1 : 0.05;
    const confluence = clamp01(0.46 + poolBonus + (p.useTrendFilter ? 0.1 : 0) + (brk ? 0.1 : 0) + Math.min(best.wickPct, 0.7) * 0.15);

    return {
      direction: best.dir,
      entry,
      structureLevel: best.extreme,
      confluence,
      setup: `${best.pool.kind}-sweep`,
      order: p.useFibLimit ? "limit" : "market",
      ...(p.useFibLimit ? { validUntilBars: p.limitExpiryBars } : {}),
      ...(confirm ? { confirm: "15min" as const } : {}),
      notes: [
        `Price swept the ${poolName} ${best.pool.side} (${best.pool.price.toPrecision(6)}) by ${best.breachAtr.toFixed(2)}×ATR and closed back ${buy ? "above" : "below"} it${barsTaken > 1 ? ` after ${barsTaken} bars` : ""}`,
        ...(brk
          ? [
              `price then closed ${buy ? "above" : "below"} the nearest swing ${buy ? "high" : "low"} (${brk.level.toPrecision(6)}) ${i - sweepIdx} bar${i - sweepIdx === 1 ? "" : "s"} later, with a candle body of ${brk.displacementAtr.toFixed(1)}×ATR`,
            ]
          : []),
        confirm
          ? `waits up to ${p.limitExpiryBars} bars for price to return to the 50% level of the ${brk ? "move from the sweep" : "closed candle"} and for a 15-minute candle to reject it`
          : p.useFibLimit
          ? `pending limit entry at the 50% level of the ${brk ? "move from the sweep" : "closed candle"} (cancels after ${p.limitExpiryBars} bars if unfilled or if TP1 hits first)`
          : p.useTrendFilter
            ? `aligned with the higher-timeframe EMA ${p.biasFast}/${p.biasSlow} ${bias} trend`
            : `higher-timeframe trend filter off`,
        `stop anchored beyond the sweep ${buy ? "low" : "high"} (${best.extreme.toPrecision(6)})`,
      ],
      indicators: {
        poolLevel: best.pool.price,
        sweepExtreme: best.extreme,
        breachAtr: best.breachAtr,
        atr: a,
        ...(brk ? { structureBreak: brk.level, moveEnd: brk.legEnd, displacementAtr: brk.displacementAtr } : {}),
        ...(p.useTrendFilter ? { biasAligned: 1 } : {}),
        ...(p.useFibLimit ? { fib50: entry } : {}),
      },
    };
  },
};
