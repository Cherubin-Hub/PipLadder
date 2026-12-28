import "server-only";
import { explain, explainStatus } from "../ai/explain";
import { confirmFrom, CONFIRM_SECONDS, coveredByConfirm, needsConfirmBars, replayConfirm } from "../engine/confirm";
import { evaluate } from "../engine/evaluate";
import type { Settings, Signal } from "../engine/schema";
import { isWeekend } from "../engine/sessions";
import { afterTrigger, computeStats, updateSignal } from "../engine/tracker";
import { TF_SECONDS, TIMEFRAMES, type Candle } from "../engine/types";
import { TwelveDataFeed } from "../market/twelvedata";
import { store } from "./db";
import { measureReactions, newsForEngine, refreshNews, refreshResults } from "./news";
import { buildSignal, computeOverlays } from "./signals";

/**
 * Hosted mode (Vercel + Supabase): one stateless pass per run, triggered every 15 minutes by a
 * Vercel Schedule. The first run of each hour is a full scan. The others only check signals
 * waiting for a 15-minute entry confirmation (1 credit per pair that has one), and cost
 * nothing when there are none (after high-impact news they also measure how price moved, 1 credit
 * per pair, at most 4 a run). A full scan: for each pair it downloads the latest candles (1 Twelve Data credit),
 * tracks open signals against every candle closed since the last run, evaluates the
 * strategy on each of those candles and stores everything.
 * Safe to run twice: a per-pair cursor means each closed candle is processed once, and a
 * lease stops two runs overlapping.
 */

const HISTORY = 500;
/** After a long outage, catch up on at most this many missed candles per pair. */
const MAX_CATCH_UP = 48;
/** The function may run for 300 s (maxDuration); the lease covers the whole run. */
const LEASE_SECONDS = 300;
/**
 * Total time the scan may spend on AI explanations. A slow or overloaded provider (Gemini 504s
 * with retries can take minutes per signal) must not push the run past maxDuration before the
 * scan record is saved. Signals not explained in time keep their rule-based reason.
 */
const AI_BUDGET_MS = 90_000;

export interface PairState {
  price: number | null;
  priceTime: number | null;
  forming: Candle | null;
  lastEval: { time: number; result: string } | null;
}

export interface ScanStatus {
  at: number; // unix sec
  ok: boolean;
  message: string;
  newSignals: number;
  updatedSignals: number;
  credits: number;
}

export interface ScanReport extends ScanStatus {
  skipped?: string;
}

const cursorKey = (pair: string, tf: string) => `cursor:${pair}:${tf}`;
const pairKey = (pair: string) => `pair:${pair}`;

const FULL_SCAN = "fullscan";

/** "full" scans now. "auto" (the schedule) does a full scan once an hour, else only the 15-minute checks. */
export async function runScan(mode: "full" | "auto" = "full"): Promise<ScanReport> {
  const db = await store();
  const now = Math.floor(Date.now() / 1000);
  if (!(await db.acquireLease("scan", LEASE_SECONDS))) {
    return { at: now, ok: true, message: "Another scan is already running.", newSignals: 0, updatedSignals: 0, credits: 0, skipped: "locked" };
  }
  try {
    // The minute's margin stops a run just before the hour from counting as the next hour's scan.
    const hour = Math.floor((now - 60) / 3600);
    if (mode === "auto" && (await db.getState<number>(FULL_SCAN)) === hour) return await confirmOnly(db, now);
    const report = await scanOnce(db, now);
    await db.setState(FULL_SCAN, hour);
    await db.setState("scan", report satisfies ScanStatus);
    return report;
  } catch (e) {
    const report: ScanStatus = { at: now, ok: false, message: (e as Error).message, newSignals: 0, updatedSignals: 0, credits: 0 };
    await db.setState("scan", report);
    return report;
  } finally {
    await db.releaseLease("scan");
    await db.flush();
  }
}

type Db = Awaited<ReturnType<typeof store>>;

/** Apply new 15-minute candles to this pair's signals that need them. Uses 1 credit if there are any. */
async function confirmPair(feed: TwelveDataFeed, pair: string, active: Signal[], settings: Settings, now: number, save: (s: Signal) => Promise<void>) {
  const waiting = active.filter((a) => a.pair === pair && needsConfirmBars(a));
  const since = Math.min(...waiting.map(confirmFrom));
  if (!waiting.length || now - since < CONFIRM_SECONDS) return { credits: 0, updated: 0 };
  const bars = await withCreditRetry(() => feed.confirmBars(pair, since));
  let updated = 0;
  for (const sig of waiting) {
    const next = replayConfirm(sig, bars, settings.risk.expiryBars);
    if (next === sig) continue;
    await save(next);
    if (next.status !== sig.status) updated++;
  }
  return { credits: 1, updated };
}

/** The runs between full scans. The dashboard's scan status only changes if something happened. */
async function confirmOnly(db: Db, now: number): Promise<ScanReport> {
  const settings = await db.getSettings();
  const report = await confirmEntries(db, now, settings);
  await refreshResults(); // official statistics, no credits
  // Here and not in the full scan, which needs the plan's credits per minute for its own candles.
  const key = process.env.TWELVEDATA_API_KEY?.trim();
  if (!key || isWeekend(now)) return report;
  const feed = new TwelveDataFeed(key, { creditsPerMinute: settings.creditsPerMinute, creditsPerDay: settings.creditsPerDay });
  return { ...report, credits: report.credits + (await measureReactions(feed, settings.pairs)) };
}

async function confirmEntries(db: Db, now: number, settings: Settings): Promise<ScanReport> {
  const idle: ScanReport = { at: now, ok: true, message: "No signal is waiting for a 15-minute confirmation.", newSignals: 0, updatedSignals: 0, credits: 0, skipped: "nothing to confirm" };
  if (isWeekend(now)) return idle;
  const active = (await db.listSignals({ activeOnly: true, feed: "twelvedata", limit: 500 })).filter((s) => settings.pairs.includes(s.pair));
  const pairs = [...new Set(active.filter(needsConfirmBars).map((s) => s.pair))];
  if (!pairs.length) return idle;
  const key = process.env.TWELVEDATA_API_KEY?.trim();
  if (!key) throw new Error("TWELVEDATA_API_KEY is not set.");
  const feed = new TwelveDataFeed(key, { creditsPerMinute: settings.creditsPerMinute, creditsPerDay: settings.creditsPerDay });
  const failures: string[] = [];
  let credits = 0;
  let updated = 0;
  for (const pair of pairs) {
    try {
      const r = await confirmPair(feed, pair, active, settings, now, (s) => db.upsertSignal(s));
      credits += r.credits;
      updated += r.updated;
    } catch (e) {
      failures.push(`${pair}: ${(e as Error).message}`);
    }
  }
  const message = [`Checked 15-minute entries on ${pairs.length} pair${pairs.length === 1 ? "" : "s"}, ${updated} updated`, ...(failures.length ? [`failed: ${failures.join("; ")}`] : [])].join(", ");
  const report: ScanStatus = { at: now, ok: !failures.length, message, newSignals: 0, updatedSignals: updated, credits };
  if (updated || failures.length) await db.setState("scan", report);
  return report;
}

async function scanOnce(db: Db, now: number): Promise<ScanStatus> {
  const key = process.env.TWELVEDATA_API_KEY?.trim();
  if (!key) throw new Error("TWELVEDATA_API_KEY is not set.");
  const settings: Settings = await db.getSettings();
  await refreshNews();
  const news = await newsForEngine(settings);
  const tf = settings.timeframe;
  const tfSec = TF_SECONDS[tf];
  const feed = new TwelveDataFeed(key, { creditsPerMinute: settings.creditsPerMinute, creditsPerDay: settings.creditsPerDay });

  let active = (await db.listSignals({ activeOnly: true, feed: "twelvedata", limit: 500 })).filter((s) => settings.pairs.includes(s.pair));
  const created: { sig: Signal; notes: string[] }[] = [];
  const failures: string[] = [];
  const lateChecks: string[] = [];
  let updated = 0;
  let credits = 0;

  const save = async (s: Signal) => {
    active = s.active ? active.map((a) => (a.id === s.id ? s : a)) : active.filter((a) => a.id !== s.id);
    await db.upsertSignal(s);
  };

  for (const pair of settings.pairs) {
    // Before the chart candles, which take over tracking once a confirmed trade's hour is complete.
    try {
      const r = await confirmPair(feed, pair, active, settings, now, save);
      credits += r.credits;
      updated += r.updated;
    } catch (e) {
      // Caught up from where it stopped by the next run.
      lateChecks.push(`${pair}: ${(e as Error).message}`);
    }
    try {
      const { closed, forming } = await withCreditRetry(() => feed.history(pair, tf, HISTORY));
      credits += 1;
      if (!closed.length) throw new Error("no candles returned");
      await db.saveCandles(pair, tf, closed.slice(-HISTORY));

      const done = await scannedUntil(db, pair);
      // First run for this pair: start from the latest closed candle, without backfilling signals.
      const fresh = done === null ? closed.slice(-1) : closed.filter((c) => c.time >= done).slice(-MAX_CATCH_UP);
      let lastEval: PairState["lastEval"] = (await db.getState<PairState>(pairKey(pair)))?.lastEval ?? null;

      for (const bar of fresh) {
        const idx = closed.indexOf(bar);
        const range = { high: bar.high, low: bar.low, close: bar.close, time: bar.time + tfSec, start: bar.time, isBarClose: true };
        // 1) Track open signals (never against their own trigger candle).
        for (const sig of active.filter((a) => a.pair === pair && afterTrigger(a, bar.time) && !coveredByConfirm(a, bar.time))) {
          const next = updateSignal(sig, range, settings.risk.expiryBars);
          if (!next) continue;
          await save(next);
          updated++;
        }
        // 2) Evaluate the strategy on closed candles up to this one.
        const res = evaluate(pair, closed.slice(Math.max(0, idx + 1 - HISTORY), idx + 1), settings, tf, news.events);
        let result = res.kind === "none" ? res.reason : `${res.levels.direction} signal`;
        if (res.kind === "signal") {
          if (active.some((a) => a.pair === pair && a.direction === res.levels.direction)) {
            result = `cooldown: ${res.levels.direction} already open`;
          } else {
            const sig = buildSignal(pair, bar, res, settings, "twelvedata");
            active.push(sig);
            await db.upsertSignal(sig);
            created.push({ sig, notes: res.raw.notes });
          }
        }
        lastEval = { time: bar.time, result };
      }
      await db.setState(cursorKey(pair, tf), closed[closed.length - 1].time);

      const last = forming ?? closed[closed.length - 1];
      await db.setState(pairKey(pair), { price: last.close, priceTime: now, forming, lastEval } satisfies PairState);
    } catch (e) {
      failures.push(`${pair}: ${(e as Error).message}`);
    }
  }

  // 3) AI explanations last, so a slow provider never delays storing the numbers.
  if (settings.aiNotes) {
    const aiDeadline = Date.now() + AI_BUDGET_MS;
    for (const { sig, notes } of created) {
      const left = aiDeadline - Date.now();
      if (left <= 0) break;
      const out = await withTimeout(explain(sig, notes, settings.aiProvider).catch(() => null), left);
      if (!out) continue;
      const cur = active.find((a) => a.id === sig.id) ?? sig;
      await db.upsertSignal({ ...cur, confidence_reason: out.text, reason_source: out.source });
    }
  }

  const ok = failures.length < settings.pairs.length;
  const parts = [`Scanned ${settings.pairs.length - failures.length}/${settings.pairs.length} pairs`, `${created.length} new signal${created.length === 1 ? "" : "s"}`];
  if (failures.length) parts.push(`failed: ${failures.join("; ")}`);
  if (lateChecks.length) parts.push(`15-minute check failed: ${lateChecks.join("; ")}`);
  if (news.problem) parts.push(news.problem);
  return { at: now, ok: ok && failures.length === 0 && lateChecks.length === 0, message: parts.join(", "), newSignals: created.length, updatedSignals: updated, credits };
}

/**
 * When the last candle processed for this pair closed (unix sec), on any timeframe. After the
 * timeframe changes, the scan goes on from there instead of from that timeframe's own old cursor,
 * which would replay candles that open signals were already checked against.
 */
async function scannedUntil(db: Db, pair: string): Promise<number | null> {
  const ends = await Promise.all(
    TIMEFRAMES.map(async (tf) => {
      const open = await db.getState<number>(cursorKey(pair, tf));
      return open === null ? null : open + TF_SECONDS[tf];
    }),
  );
  const known = ends.filter((x) => x !== null);
  return known.length ? Math.max(...known) : null;
}

/** Resolves to null if the promise has not settled within ms. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** The free plan allows 8 credits a minute: on HTTP 429, wait for the window to reset and retry once. */
async function withCreditRetry<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (e) {
    if (!/HTTP 429|credits/i.test((e as Error).message)) throw e;
    await new Promise((r) => setTimeout(r, 62_000));
    return await request();
  }
}

/** Dashboard data in hosted mode: the same shape as the live engine's snapshot, read from storage. */
export async function hostedSnapshot() {
  const db = await store();
  const settings = await db.getSettings();
  const scan = await db.getState<ScanStatus>("scan");
  const pairs = await Promise.all(
    settings.pairs.map(async (pair) => {
      const candles = await db.getCandles(pair, settings.timeframe, 400);
      const st = await db.getState<PairState>(pairKey(pair));
      return {
        pair,
        candles,
        forming: st?.forming && candles.length && st.forming.time > candles[candles.length - 1].time ? st.forming : null,
        price: st?.price ?? candles.at(-1)?.close ?? null,
        overlays: computeOverlays(candles),
        lastEval: st?.lastEval ?? null,
      };
    }),
  );
  const ai = explainStatus(settings.aiProvider);
  const nowSec = Math.floor(Date.now() / 1000);
  const stale = scan ? nowSec - scan.at > 2.5 * 3600 : true;
  const status = {
    source: "twelvedata" as const,
    level: (!scan ? "warn" : !scan.ok ? "error" : stale ? "warn" : "ok") as "ok" | "warn" | "error",
    message: !scan
      ? "Waiting for the first hourly scan."
      : `${scan.ok ? "" : "Last scan had problems: "}${scan.message}. Last scan ${new Date(scan.at * 1000).toISOString().slice(11, 16)} UTC${stale ? " (overdue)" : ""}.`,
    ai: { enabled: settings.aiNotes, ...ai },
    clock: nowSec,
    lastScan: scan?.at ?? null,
  };
  const signals = await db.listSignals({ feed: "twelvedata", limit: 100 });
  return {
    mode: "hosted" as "live" | "hosted",
    settings,
    status,
    pairs,
    signals,
    stats: computeStats(await db.listSignals({ feed: "twelvedata", limit: 5000 })),
  };
}
