import "server-only";
import { explain, explainStatus, resetExplainState } from "../ai/explain";
import { CONFIRM_SECONDS, confirmFrom, coveredByConfirm, needsConfirmBars, replayConfirm } from "../engine/confirm";
import { evaluate } from "../engine/evaluate";
import type { NewsEvent } from "../engine/news";
import type { Settings, Signal } from "../engine/schema";
import { afterTrigger, computeStats, updateSignal } from "../engine/tracker";
import { TF_SECONDS, type Candle } from "../engine/types";
import { DemoFeed } from "../market/demo";
import type { Feed } from "../market/feed";
import { TwelveDataFeed } from "../market/twelvedata";
import { getSettings, listSignals, saveSettings, upsertSignal } from "./db";
import { measureReactions, newsForEngine, refreshNews, refreshResults } from "./news";
import { buildSignal, computeOverlays, type Overlays } from "./signals";

export type { Overlays } from "./signals";

const MAX_BARS = 600;
const HISTORY_BARS = 500;
/** Ask for a 15-minute candle this long after it closes, and once more if the provider was late. */
const CONFIRM_DELAY = 5;
const CONFIRM_RETRY = 30;
/** How often to look for new calendar data and unmeasured news reactions. The calendar itself is fetched hourly. */
const NEWS_CHECK_MS = 15 * 60_000;

export type EngineEvent =
  | { type: "tick"; pair: string; price: number; time: number; forming: Candle }
  | { type: "bar"; pair: string; bar: Candle; overlays: Overlays }
  | { type: "signal"; signal: Signal }
  | { type: "eval"; pair: string; time: number; result: string }
  | { type: "status"; status: EngineStatus }
  | { type: "reset" };

export interface EngineStatus {
  source: "demo" | "twelvedata";
  level: "ok" | "warn" | "error";
  message: string;
  ai: { enabled: boolean; provider: "claude" | "gemini"; model: string; lastError: string | null };
  clock: number;
  /** Hosted mode: when the last hourly scan ran (unix sec). */
  lastScan?: number | null;
}

class Engine {
  settings!: Settings;
  private feed: Feed | null = null;
  private candles = new Map<string, Candle[]>();
  private forming = new Map<string, Candle>();
  private lastPrice = new Map<string, number>();
  private lastEval = new Map<string, { time: number; result: string }>();
  private active: Signal[] = [];
  private subs = new Set<(e: EngineEvent) => void>();
  private status: Omit<EngineStatus, "ai" | "clock"> = { source: "demo", level: "ok", message: "starting" };
  private starting: Promise<void> | null = null;
  private confirmTimer: ReturnType<typeof setInterval> | null = null;
  private newsTimer: ReturnType<typeof setInterval> | null = null;
  /** Calendar for the news pause: empty when it is off, and on the demo feed, whose clock is simulated. */
  private news: NewsEvent[] = [];
  /** Per pair: the last 15-minute close asked for, and how often. */
  private confirmTries = new Map<string, { close: number; tries: number }>();

  ensureStarted() {
    this.starting ??= this.start();
    return this.starting;
  }

  subscribe(fn: (e: EngineEvent) => void) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  private emit(e: EngineEvent) {
    for (const fn of this.subs) {
      try {
        fn(e);
      } catch {
        /* a dead subscriber must not break the engine */
      }
    }
  }

  private async start() {
    this.settings = await getSettings();
    const s = this.settings;
    const key = process.env.TWELVEDATA_API_KEY?.trim();
    const useTd = s.dataSource === "twelvedata" || (s.dataSource === "auto" && !!key);
    if (useTd && !key) {
      this.status = { source: "demo", level: "warn", message: "Twelve Data selected but TWELVEDATA_API_KEY is not set. Using the demo feed." };
    }
    const latest = (await listSignals({ feed: "demo", limit: 1 }))[0];
    this.feed = useTd && key
      ? new TwelveDataFeed(key, { creditsPerMinute: s.creditsPerMinute, creditsPerDay: s.creditsPerDay })
      : new DemoFeed(s.demoBarSeconds, latest ? latest.bar_time + 86400 : 0);
    this.status.source = this.feed.kind;

    // Only this feed's open signals are tracked. Signals from the other feed are left as they
    // are: demo ones would be scored against unrelated real prices, and live ones resume
    // tracking when the live feed is back.
    const stillOpen = await listSignals({ activeOnly: true, feed: this.feed.kind, limit: 500 });
    if (this.feed.kind === "demo") {
      // Every demo run simulates a fresh market, so demo signals left open by an earlier run
      // can't be tracked. Close them at 0R instead of scoring them against unrelated prices.
      const at = new Date(this.feed.now() * 1000).toISOString();
      for (const sig of stillOpen) {
        await upsertSignal(
          sig.status === "pending"
            ? { ...sig, active: false, status: "cancelled", result_r: null, closed_at: at }
            : { ...sig, active: false, status: sig.status === "tp1" ? "tp1" : "expired", result_r: sig.status === "tp1" ? sig.result_r : 0, closed_at: at },
        );
      }
      this.active = [];
    } else {
      this.active = stillOpen.filter((x) => s.pairs.includes(x.pair));
    }

    for (const pair of s.pairs) {
      try {
        const { closed, forming } = await this.feed.history(pair, s.timeframe, HISTORY_BARS);
        this.candles.set(pair, closed.slice(-MAX_BARS));
        if (forming) this.forming.set(pair, forming);
        const last = forming ?? closed[closed.length - 1];
        if (last) this.lastPrice.set(pair, last.close);
      } catch (e) {
        this.candles.set(pair, []);
        this.setStatus("error", `History for ${pair} failed: ${(e as Error).message}`);
      }
    }

    this.confirmTries.clear();
    this.confirmTimer = setInterval(() => this.checkConfirmations(), 1000);
    this.news = [];
    if (this.feed.kind === "twelvedata") {
      const feed = this.feed;
      this.news = (await newsForEngine(s)).events; // the stored calendar, so a slow download can't delay the start
      void this.checkNews(feed);
      this.newsTimer = setInterval(() => void this.checkNews(feed), NEWS_CHECK_MS);
    }

    this.feed.start(s.pairs, s.timeframe, {
      tick: (pair, price, time) => this.onTick(pair, price, time),
      barClosed: (pair, bar) => void this.onBar(pair, bar),
      status: (level, message) => this.setStatus(level, message),
    });
  }

  async restart(next: Settings) {
    await this.ensureStarted();
    this.feed?.stop();
    if (this.confirmTimer) clearInterval(this.confirmTimer);
    if (this.newsTimer) clearInterval(this.newsTimer);
    this.newsTimer = null;
    await saveSettings(next);
    this.candles.clear();
    this.forming.clear();
    this.lastPrice.clear();
    this.lastEval.clear();
    resetExplainState();
    this.status = { source: "demo", level: "ok", message: "restarting" };
    this.starting = this.start();
    await this.starting;
    this.emit({ type: "reset" });
  }

  private setStatus(level: EngineStatus["level"], message: string) {
    this.status = { ...this.status, level, message };
    this.emit({ type: "status", status: this.getStatus() });
  }

  getStatus(): EngineStatus {
    const ai = explainStatus(this.settings?.aiProvider ?? "auto");
    return {
      ...this.status,
      ai: { enabled: this.settings?.aiNotes ?? false, ...ai },
      clock: this.feed?.now() ?? Math.floor(Date.now() / 1000),
    };
  }

  private onTick(pair: string, price: number, time: number) {
    if (!Number.isFinite(price)) return;
    this.lastPrice.set(pair, price);
    const tfSec = TF_SECONDS[this.settings.timeframe];
    const barTime = Math.floor(time / tfSec) * tfSec;
    let f = this.forming.get(pair);
    if (!f || f.time !== barTime) {
      const prevClose = this.candles.get(pair)?.at(-1)?.close ?? price;
      f = { time: barTime, open: prevClose, high: Math.max(prevClose, price), low: Math.min(prevClose, price), close: price };
    }
    f = { ...f, high: Math.max(f.high, price), low: Math.min(f.low, price), close: price };
    this.forming.set(pair, f);
    this.track(pair, { high: price, low: price, close: price, time, isBarClose: false });
    this.emit({ type: "tick", pair, price, time, forming: f });
  }

  private async onBar(pair: string, bar: Candle) {
    const list = this.candles.get(pair) ?? [];
    if (list.length && bar.time <= list[list.length - 1].time) return; // duplicate / out of order
    list.push(bar);
    if (list.length > MAX_BARS) list.splice(0, list.length - MAX_BARS);
    this.candles.set(pair, list);
    if (this.forming.get(pair)?.time === bar.time) this.forming.delete(pair);
    this.lastPrice.set(pair, bar.close);

    // 1) Track existing signals against the full closed bar (catches wicks ticks missed).
    this.track(pair, { high: bar.high, low: bar.low, close: bar.close, time: bar.time + TF_SECONDS[this.settings.timeframe], start: bar.time, isBarClose: true });

    this.emit({ type: "bar", pair, bar, overlays: this.overlays(pair, 3) });

    // 2) Evaluate the active strategy on CLOSED candles only.
    const res = evaluate(pair, list, this.settings, this.settings.timeframe, this.news);
    let result = res.kind === "none" ? res.reason : `${res.levels.direction} signal`;
    if (res.kind === "signal") {
      const dup = this.active.some((a) => a.pair === pair && a.direction === res.levels.direction);
      if (dup) {
        result = `cooldown: ${res.levels.direction} already open`;
      } else {
        await this.createSignal(pair, bar, res);
      }
    }
    const ev = { time: bar.time, result };
    this.lastEval.set(pair, ev);
    this.emit({ type: "eval", pair, ...ev });
  }

  /** Refresh the calendar (at most hourly), then measure finished events in the background. */
  private async checkNews(feed: Feed) {
    await refreshNews();
    const { events, problem } = await newsForEngine(this.settings);
    if (this.feed !== feed) return; // restarted meanwhile
    this.news = events;
    if (problem) this.setStatus("warn", `${problem}.`);
    void refreshResults();
    void measureReactions(feed, this.settings.pairs);
  }

  private async createSignal(pair: string, bar: Candle, res: Extract<ReturnType<typeof evaluate>, { kind: "signal" }>) {
    const base = buildSignal(pair, bar, res, this.settings, this.feed?.kind ?? "demo");
    this.active.push(base);
    await upsertSignal(base);
    this.emit({ type: "signal", signal: base });

    // The AI provider writes the explanation asynchronously; numbers are never sent back into the signal.
    if (this.settings.aiNotes) {
      void explain(base, res.raw.notes, this.settings.aiProvider).then(async (out) => {
        if (!out) return this.emit({ type: "status", status: this.getStatus() });
        const cur = this.active.find((a) => a.id === base.id) ?? base;
        const updated: Signal = { ...cur, confidence_reason: out.text, reason_source: out.source };
        this.replaceActive(updated);
        await upsertSignal(updated);
        this.emit({ type: "signal", signal: updated });
      });
    }
  }

  /**
   * After each 15-minute close, fetch 15-minute candles for pairs with a signal that needs them
   * (1 Twelve Data credit per pair). A failed or late fetch is caught up at the next close.
   */
  private checkConfirmations() {
    const feed = this.feed;
    if (!feed) return;
    const live = feed.kind === "twelvedata";
    const now = feed.now();
    const close = Math.floor((now - (live ? CONFIRM_DELAY : 0)) / CONFIRM_SECONDS) * CONFIRM_SECONDS;
    const waiting = this.active.filter((a) => needsConfirmBars(a) && confirmFrom(a) < close);
    for (const pair of new Set(waiting.map((a) => a.pair))) {
      const last = this.confirmTries.get(pair);
      const tries = last?.close === close ? last.tries : 0;
      if (live && (tries >= 2 || (tries === 1 && now < close + CONFIRM_RETRY))) continue;
      this.confirmTries.set(pair, { close, tries: tries + 1 });
      void this.confirmPair(feed, pair);
    }
  }

  private async confirmPair(feed: Feed, pair: string) {
    const since = Math.min(...this.active.filter((a) => a.pair === pair && needsConfirmBars(a)).map(confirmFrom));
    try {
      const bars = await feed.confirmBars(pair, since);
      if (this.feed !== feed) return; // restarted meanwhile
      for (const sig of this.active.filter((a) => a.pair === pair)) {
        const next = replayConfirm(sig, bars, this.settings.risk.expiryBars);
        if (next === sig) continue;
        this.replaceActive(next);
        void upsertSignal(next);
        this.emit({ type: "signal", signal: next });
      }
    } catch (e) {
      this.setStatus("error", `15-minute candles for ${pair} failed: ${(e as Error).message}`);
    }
  }

  private replaceActive(s: Signal) {
    const i = this.active.findIndex((a) => a.id === s.id);
    if (i === -1) return;
    if (s.active) this.active[i] = s;
    else this.active.splice(i, 1);
  }

  private track(pair: string, r: Parameters<typeof updateSignal>[1]) {
    for (const sig of this.active.filter((a) => a.pair === pair)) {
      // Never evaluate a signal against its own trigger bar.
      if (r.isBarClose && !afterTrigger(sig, r.start ?? r.time)) continue;
      // Waiting for, or just past, a 15-minute confirmation: 15-minute candles track it.
      if (r.isBarClose && coveredByConfirm(sig, r.start ?? r.time)) continue;
      const next = updateSignal(sig, r, this.settings.risk.expiryBars);
      if (!next) continue;
      this.replaceActive(next);
      void upsertSignal(next);
      this.emit({ type: "signal", signal: next });
    }
  }

  overlays(pair: string, tail?: number): Overlays {
    return computeOverlays(this.candles.get(pair) ?? [], tail);
  }

  async snapshot() {
    await this.ensureStarted();
    const feed = this.feed?.kind ?? "demo";
    const recent = await listSignals({ feed, limit: 100 });
    const pairs = this.settings.pairs.map((pair) => ({
      pair,
      candles: (this.candles.get(pair) ?? []).slice(-400),
      forming: this.forming.get(pair) ?? null,
      price: this.lastPrice.get(pair) ?? null,
      overlays: this.overlays(pair),
      lastEval: this.lastEval.get(pair) ?? null,
    }));
    return {
      mode: "live" as "live" | "hosted",
      settings: this.settings,
      status: this.getStatus(),
      pairs,
      signals: recent,
      stats: computeStats(await listSignals({ feed, limit: 5000 })),
    };
  }
}

export type Snapshot = Awaited<ReturnType<Engine["snapshot"]>>;

/** One engine per server process, surviving dev hot-reloads. */
export function engine(): Engine {
  const g = globalThis as unknown as { __fxEngine?: Engine };
  g.__fxEngine ??= new Engine();
  return g.__fxEngine;
}
