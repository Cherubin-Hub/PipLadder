"use client";

import { DirectionArrow } from "@/components/DirectionMark";
import { useEffect, useState } from "react";
import { formatPrice } from "@/lib/engine/pips";
import type { Signal } from "@/lib/engine/schema";
import type { Stats } from "@/lib/engine/tracker";

const STRATEGIES = [
  { id: "", label: "All strategies" },
  { id: "ema-rsi", label: "EMA cross + RSI" },
  { id: "sr", label: "Support/resistance" },
  { id: "smc", label: "Smart money" },
];
const STATUSES = [
  { id: "", label: "Any outcome" },
  { id: "open", label: "Open" },
  { id: "tp1", label: "TP1 hit" },
  { id: "tp2", label: "TP2 hit" },
  { id: "sl", label: "Stopped out" },
  { id: "expired", label: "Expired" },
];
const SOURCES = [
  { id: "twelvedata", label: "Live (Twelve Data)" },
  { id: "demo", label: "Demo (simulated)" },
  { id: "", label: "All sources" },
];
const OUTCOME: Record<Signal["status"], string> = { pending: "Pending", cancelled: "Cancelled", open: "Open", tp1: "TP1", tp2: "TP2", sl: "Stopped", expired: "Expired" };

export function HistoryTable() {
  const [pair, setPair] = useState("");
  const [strategy, setStrategy] = useState("");
  const [status, setStatus] = useState("");
  const [feed, setFeed] = useState("twelvedata");
  const [data, setData] = useState<{ signals: Signal[]; stats: Stats } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pairs, setPairs] = useState<string[]>([]);
  const [reload, setReload] = useState(0);
  const [clearing, setClearing] = useState(false);

  async function clearHistory() {
    const n = data?.stats.total ?? 0;
    if (!window.confirm(`Delete all ${n} signals from history? This can't be undone. The engine restarts afterwards.`)) return;
    setClearing(true);
    try {
      const r = await fetch("/api/signals", { method: "DELETE" });
      if (!r.ok) throw new Error(`Server returned ${r.status}`);
      setReload((x) => x + 1);
    } catch (e) {
      setError(`Could not clear history: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setClearing(false);
    }
  }

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((j) => setPairs(j.meta.pairs))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const qs = new URLSearchParams({ limit: "1000" });
    if (pair) qs.set("pair", pair);
    if (strategy) qs.set("strategy", strategy);
    if (status) qs.set("status", status);
    if (feed) qs.set("feed", feed);
    const ctrl = new AbortController();
    fetch(`/api/signals?${qs}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Server returned ${r.status}`))))
      .then((j) => {
        setData(j);
        setError(null);
      })
      .catch((e) => e.name !== "AbortError" && setError(`Could not load history: ${e.message}`));
    return () => ctrl.abort();
  }, [pair, strategy, status, feed, reload]);

  const s = data?.stats;
  const select = "rounded border border-rule bg-panel px-2 py-1.5 text-sm";

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Signal history</h1>
        <button
          type="button"
          onClick={clearHistory}
          disabled={clearing || !data?.stats.total}
          className="rounded border border-rule px-3 py-1.5 text-sm text-muted hover:border-short hover:text-short disabled:opacity-50"
        >
          {clearing ? "Clearing…" : "Clear history"}
        </button>
      </div>
      <p className="mt-1 max-w-[70ch] text-sm text-muted">
        Every signal the engine produced, with its outcome. A signal counts as a win once TP1 is reached; after TP1 the stop moves to entry.
        If the stop and a target fall inside the same bar, the stop is assumed to have hit first.
      </p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Pair
          <select className={select} value={pair} onChange={(e) => setPair(e.target.value)}>
            <option value="">All pairs</option>
            {pairs.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Strategy
          <select className={select} value={strategy} onChange={(e) => setStrategy(e.target.value)}>
            {STRATEGIES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Source
          <select className={select} value={feed} onChange={(e) => setFeed(e.target.value)}>
            {SOURCES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Outcome
          <select className={select} value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUSES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        {s && (
          <dl className="ml-auto flex gap-6 text-sm">
            <div><dt className="text-xs text-muted">Signals</dt><dd className="price">{s.total}</dd></div>
            <div><dt className="text-xs text-muted">Win rate</dt><dd className="price">{s.winRate != null ? `${Math.round(s.winRate * 100)}%` : "–"}</dd></div>
            <div><dt className="text-xs text-muted">Avg result</dt><dd className="price">{s.avgR != null ? `${s.avgR > 0 ? "+" : ""}${s.avgR}R` : "–"}</dd></div>
            <div><dt className="text-xs text-muted">Total</dt><dd className={`price ${s.totalR >= 0 ? "text-long" : "text-short"}`}>{s.totalR > 0 ? "+" : ""}{s.totalR}R</dd></div>
          </dl>
        )}
      </div>

      {error && <p className="mt-4 text-sm text-short" role="alert">{error}</p>}

      <div className="mt-4 overflow-x-auto rounded-md border border-rule">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-panel text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2 font-normal">Time (UTC)</th>
              <th className="px-3 py-2 font-normal">Pair</th>
              <th className="px-3 py-2 font-normal">Side</th>
              <th className="px-3 py-2 font-normal">Strategy</th>
              <th className="px-3 py-2 text-right font-normal">Entry</th>
              <th className="px-3 py-2 text-right font-normal">Stop</th>
              <th className="px-3 py-2 text-right font-normal">TP1</th>
              <th className="px-3 py-2 text-right font-normal">TP2</th>
              <th className="px-3 py-2 text-right font-normal">Confidence</th>
              <th className="px-3 py-2 font-normal">Outcome</th>
              <th className="px-3 py-2 text-right font-normal">Result</th>
            </tr>
          </thead>
          <tbody>
            {data?.signals.map((x) => (
              <tr key={x.id} className="border-t border-rule align-top hover:bg-panel/60">
                <td className="price whitespace-nowrap px-3 py-2 text-muted">{x.created_at.slice(0, 16).replace("T", " ")}</td>
                <td className="px-3 py-2">
                  {x.pair} <span className="text-xs text-muted">{x.timeframe}</span>
                  {x.feed === "demo" && <span className="ml-1.5 rounded border border-rule px-1 text-[10px] uppercase tracking-wide text-muted">Demo</span>}
                </td>
                <td className={`px-3 py-2 font-medium ${x.direction === "BUY" ? "text-long" : "text-short"}`}><span className="inline-flex items-center gap-1.5"><DirectionArrow buy={x.direction === "BUY"} />{x.direction === "BUY" ? "Buy" : "Sell"}</span></td>
                <td className="px-3 py-2 text-muted" title={x.confidence_reason}>{STRATEGIES.find((o) => o.id === x.strategy)?.label} · {x.setup}</td>
                <td className="price px-3 py-2 text-right text-entry">{formatPrice(x.pair, x.entry)}</td>
                <td className="price px-3 py-2 text-right">{formatPrice(x.pair, x.stop_loss)}</td>
                <td className="price px-3 py-2 text-right">{formatPrice(x.pair, x.take_profit_1)}</td>
                <td className="price px-3 py-2 text-right">{formatPrice(x.pair, x.take_profit_2)}</td>
                <td className="price px-3 py-2 text-right">{Math.round(x.confidence_score * 100)}</td>
                <td className={`px-3 py-2 ${x.status === "sl" ? "text-short" : x.status.startsWith("tp") ? "text-long" : "text-muted"}`}>
                  {OUTCOME[x.status]}{x.active && x.status === "tp1" ? " (running)" : ""}
                </td>
                <td className="price px-3 py-2 text-right">{x.result_r !== null && !x.active ? `${x.result_r > 0 ? "+" : ""}${x.result_r}R` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.signals.length === 0 && (
          <p className="p-6 text-center text-sm text-muted">No signals match these filters. Change a filter, or leave the Live page open so the engine can collect signals.</p>
        )}
      </div>
    </div>
  );
}
