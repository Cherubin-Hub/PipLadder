"use client";

import { useSyncExternalStore } from "react";
import type { Signal } from "../engine/schema";
import { computeStats, type Stats } from "../engine/tracker";
import type { Candle } from "../engine/types";
import type { EngineEvent, EngineStatus, ListedZone, Overlays, Snapshot } from "../server/engine";

export interface PairView {
  pair: string;
  price: number | null;
  prevClose: number | null;
  lastEval: { time: number; result: string } | null;
  zones: ListedZone[];
}

export interface UiState {
  /** live = local engine streaming over SSE; hosted = Vercel + Supabase, refreshed by polling. */
  mode: "live" | "hosted" | null;
  connected: boolean;
  ready: boolean;
  settings: Snapshot["settings"] | null;
  status: EngineStatus | null;
  pairs: PairView[];
  signals: Signal[];
  stats: Stats | null;
  version: number; // bumps on snapshot/reset so charts reload full data
  /** Signal ids that already existed at the last snapshot; anything else arrived live. */
  snapshotIds: Set<string>;
  /** Set while the first snapshot cannot be loaded; the store keeps retrying. */
  loadError: { message: string; retryAt: number } | null;
}

type TickListener = (pair: string, forming: Candle) => void;
type BarListener = (pair: string, bar: Candle, overlays: Overlays) => void;

/**
 * Tiny external store. React re-renders only on coarse state (prices are throttled);
 * the chart receives ticks/bars through direct listeners and updates imperatively.
 */
class FxStore {
  private state: UiState = {
    mode: null,
    connected: false,
    ready: false,
    settings: null,
    status: null,
    pairs: [],
    signals: [],
    stats: null,
    version: 0,
    snapshotIds: new Set(),
    loadError: null,
  };
  private listeners = new Set<() => void>();
  private tickL = new Set<TickListener>();
  private barL = new Set<BarListener>();
  private es: EventSource | null = null;
  private refs = 0;
  private started = false;
  private poll: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private lastError = "";
  private onFocus = () => void this.refresh();
  private pendingPrices = new Map<string, number>();
  private priceFlush: ReturnType<typeof setTimeout> | null = null;
  /** Full chart data from the last snapshot, read by charts on mount/reset. */
  chartData = new Map<string, { candles: Candle[]; forming: Candle | null; overlays: Overlays }>();

  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  onTick(fn: TickListener) {
    this.tickL.add(fn);
    return () => this.tickL.delete(fn);
  }
  onBar(fn: BarListener) {
    this.barL.add(fn);
    return () => this.barL.delete(fn);
  }

  private set(patch: Partial<UiState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  connect() {
    this.refs++;
    if (!this.started) {
      this.started = true;
      void this.start();
    }
    return () => this.release();
  }

  /** Ask the server which mode it runs in: hosted → poll snapshots, live → open the SSE stream. */
  private async start() {
    const snap = await this.fetchSnapshot();
    if (!this.started) return; // released while loading
    if (!snap) {
      // Don't guess the mode: a failed snapshot is an error, shown on the page, retried with backoff.
      const wait = Math.min(60, 5 * 2 ** this.failures++);
      this.set({ loadError: { message: this.lastError || "The server did not answer.", retryAt: Date.now() + wait * 1000 } });
      this.retry = setTimeout(() => {
        this.retry = null;
        void this.start();
      }, wait * 1000);
      return;
    }
    this.failures = 0;
    this.set({ loadError: null });
    if (snap.mode === "hosted") {
      this.applySnapshot(snap);
      this.set({ mode: "hosted", connected: true });
      this.poll = setInterval(() => void this.refresh(), 60_000);
      window.addEventListener("focus", this.onFocus);
      return;
    }
    this.set({ mode: "live" });
    this.openStream();
  }

  private async fetchSnapshot(): Promise<Snapshot | null> {
    try {
      const r = await fetch("/api/snapshot", { cache: "no-store" });
      if (r.status === 401) {
        // Session expired: a full page load to the login page, outside any React component.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = "/login";
        return null;
      }
      if (r.ok) return (await r.json()) as Snapshot;
      this.lastError = `The server returned an error (HTTP ${r.status}).`;
      return null;
    } catch {
      this.lastError = "Could not reach the server. Check your connection.";
      return null;
    }
  }

  /** Hosted mode: reload the snapshot (every minute, on focus, and after "Scan now"). */
  async refresh() {
    if (this.state.mode !== "hosted") return;
    const snap = await this.fetchSnapshot();
    if (!snap) return this.set({ connected: false });
    this.applySnapshot(snap, true);
    this.set({ connected: true });
  }

  private openStream() {
    if (this.es) return;
    const es = new EventSource("/api/stream");
    this.es = es;
    es.onopen = () => this.set({ connected: true });
    es.onerror = () => this.set({ connected: false }); // EventSource auto-reconnects
    const on = <T,>(name: string, fn: (d: T) => void) =>
      es.addEventListener(name, (e) => fn(JSON.parse((e as MessageEvent).data) as T));

    on<Snapshot>("snapshot", (s) => this.applySnapshot(s));
    on<Extract<EngineEvent, { type: "tick" }>>("tick", (e) => {
      this.tickL.forEach((l) => l(e.pair, e.forming));
      this.pendingPrices.set(e.pair, e.price);
      this.priceFlush ??= setTimeout(() => this.flushPrices(), 250);
    });
    on<Extract<EngineEvent, { type: "bar" }>>("bar", (e) => {
      const d = this.chartData.get(e.pair);
      if (d) {
        d.candles.push(e.bar);
        d.forming = null;
      }
      this.barL.forEach((l) => l(e.pair, e.bar, e.overlays));
      this.set({
        pairs: this.state.pairs.map((p) => (p.pair === e.pair ? { ...p, price: e.bar.close, prevClose: e.bar.close } : p)),
      });
    });
    on<Extract<EngineEvent, { type: "signal" }>>("signal", (e) => {
      const rest = this.state.signals.filter((s) => s.id !== e.signal.id);
      const signals = [e.signal, ...rest].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200);
      this.set({ signals, stats: computeStats(signals) });
    });
    on<Extract<EngineEvent, { type: "eval" }>>("eval", (e) =>
      this.set({ pairs: this.state.pairs.map((p) => (p.pair === e.pair ? { ...p, lastEval: { time: e.time, result: e.result } } : p)) }),
    );
    on<Extract<EngineEvent, { type: "zones" }>>("zones", (e) =>
      this.set({ pairs: this.state.pairs.map((p) => (p.pair === e.pair ? { ...p, zones: e.zones } : p)) }),
    );
    on<Extract<EngineEvent, { type: "status" }>>("status", (e) => this.set({ status: e.status }));
    on<Extract<EngineEvent, { type: "reset" }>>("reset", () => {
      // Engine restarted with new settings: reconnect for a fresh snapshot.
      this.es?.close();
      this.es = null;
      this.openStream();
    });
  }

  /** After a failed first load: try again now instead of waiting for the next retry. */
  retryNow() {
    if (!this.retry) return;
    clearTimeout(this.retry);
    this.retry = null;
    this.set({ loadError: this.state.loadError && { ...this.state.loadError, retryAt: Date.now() } });
    void this.start();
  }

  private release() {
    this.refs--;
    if (this.refs > 0) return;
    this.refs = 0;
    this.es?.close();
    this.es = null;
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    if (typeof window !== "undefined") window.removeEventListener("focus", this.onFocus);
    this.started = false;
  }

  private flushPrices() {
    this.priceFlush = null;
    const m = this.pendingPrices;
    this.pendingPrices = new Map();
    this.set({ pairs: this.state.pairs.map((p) => (m.has(p.pair) ? { ...p, price: m.get(p.pair)! } : p)) });
  }

  /**
   * `refresh`: a periodic hosted reload. Signals not seen before still get their arrival
   * pulse, and charts only reload (resetting zoom) when the candles actually changed.
   */
  private applySnapshot(s: Snapshot, refresh = false) {
    const sig = (m: Map<string, { candles: Candle[]; forming: Candle | null }>) =>
      [...m].map(([k, d]) => `${k}:${d.candles.at(-1)?.time}:${d.forming?.time}:${d.forming?.close}`).join("|");
    const before = sig(this.chartData);
    this.chartData.clear();
    for (const p of s.pairs) this.chartData.set(p.pair, { candles: [...p.candles], forming: p.forming, overlays: p.overlays });
    const chartsChanged = !refresh || sig(this.chartData) !== before;
    this.set({
      ready: true,
      mode: s.mode ?? "live",
      settings: s.settings,
      status: s.status,
      signals: s.signals,
      snapshotIds: refresh ? this.state.snapshotIds : new Set(s.signals.map((x) => x.id)),
      stats: s.stats,
      pairs: s.pairs.map((p) => ({
        pair: p.pair,
        price: p.price,
        prevClose: p.candles.at(-1)?.close ?? null,
        lastEval: p.lastEval,
        zones: p.zones,
      })),
      version: chartsChanged ? this.state.version + 1 : this.state.version,
    });
  }
}

export const fxStore = new FxStore();

export function useFx<T>(select: (s: UiState) => T): T {
  return useSyncExternalStore(fxStore.subscribe, () => select(fxStore.get()), () => select(fxStore.get()));
}
