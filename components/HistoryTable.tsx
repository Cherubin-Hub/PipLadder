"use client";

import { DirectionArrow } from "@/components/DirectionMark";
import { useEffect, useState } from "react";
import { formatPrice } from "@/lib/engine/pips";
import type { Signal } from "@/lib/engine/schema";
import type { Stats } from "@/lib/engine/tracker";
import { STATUS_TEXT, STRATEGY_NAME, setupText } from "@/lib/client/labels";
import { Skeleton } from "./Skeleton";

const STRATEGIES = [
  { id: "", label: "All strategies" },
  ...(Object.entries(STRATEGY_NAME) as [string, string][]).map(([id, label]) => ({ id, label })),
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

export function HistoryTable() {
  const [pair, setPair] = useState("");
  const [strategy, setStrategy] = useState("");
  const [status, setStatus] = useState("");
  const [feed, setFeed] = useState("twelvedata");
  // Results and errors are tagged with the query that produced them, so "loading" is simply
  // "the newest result is for a different query" — no extra state to keep in sync.
  const [result, setResult] = useState<{ key: string; signals: Signal[]; stats: Stats } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pairs, setPairs] = useState<string[]>([]);
  const [pairsError, setPairsError] = useState(false);
  const [reload, setReload] = useState(0);
  const [clearing, setClearing] = useState(false);

  async function clearHistory() {
    const n = data?.stats.total ?? 0;
    if (!window.confirm(`Delete all ${n} signals from history? This can't be undone. The engine restarts afterwards.`)) return;
    setClearing(true);
    setActionError(null);
    try {
      const r = await fetch("/api/signals", { method: "DELETE" });
      if (!r.ok) throw new Error(`Server returned ${r.status}`);
      setReload((x) => x + 1);
    } catch (e) {
      setActionError(`Could not clear history: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setClearing(false);
    }
  }

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => setPairs(j.meta.pairs))
      .catch(() => setPairsError(true));
  }, []);

  const qs = new URLSearchParams({ limit: "1000" });
  if (pair) qs.set("pair", pair);
  if (strategy) qs.set("strategy", strategy);
  if (status) qs.set("status", status);
  if (feed) qs.set("feed", feed);
  const query = qs.toString();
  const key = `${query}#${reload}`;

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/signals?${query}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`the server returned an error (HTTP ${r.status})`))))
      .then((j) => setResult({ key, signals: j.signals, stats: j.stats }))
      .catch((e) => e.name !== "AbortError" && setFailure({ key, message: `Could not load history: ${e.message}.` }));
    return () => ctrl.abort();
  }, [query, key]);

  const data = result;
  const error = failure?.key === key ? failure.message : actionError;
  const loading = result?.key !== key && failure?.key !== key;

  const s = data?.stats;
  const select = "rounded border border-control bg-panel px-2 py-1.5 text-sm hover:border-muted";
  const filtered = pair !== "" || strategy !== "" || status !== "" || feed !== "twelvedata";
  const emptyText = filtered
    ? "No signals match these filters. Change a filter, or wait for the engine to find new signals."
    : "No live signals yet. The engine adds them here as it finds setups.";

  return (
    <div className="mx-auto w-full max-w-6xl px-3 py-6 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Signal history</h1>
        <button
          type="button"
          onClick={clearHistory}
          disabled={clearing || !data?.stats.total}
          className="min-h-10 rounded border border-rule px-3 text-sm text-muted hover:border-short hover:text-short lg:min-h-8 disabled:cursor-not-allowed disabled:opacity-50"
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
          <select className={select} value={pair} onChange={(e) => setPair(e.target.value)} aria-describedby={pairsError ? "pairs-error" : undefined}>
            <option value="">All pairs</option>
            {pairs.map((p) => <option key={p}>{p}</option>)}
          </select>
          {pairsError && <span id="pairs-error" className="text-short">Pair list unavailable; showing all pairs.</span>}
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
          <dl className="flex w-full flex-wrap gap-x-6 gap-y-2 text-sm sm:ml-auto sm:w-auto">
            <div><dt className="text-xs text-muted">Signals</dt><dd className="price">{s.total}</dd></div>
            <div><dt className="text-xs text-muted">Win rate</dt><dd className="price">{s.winRate != null ? `${Math.round(s.winRate * 100)}%` : "–"}</dd></div>
            <div><dt className="text-xs text-muted">Avg result</dt><dd className="price">{s.avgR != null ? `${s.avgR > 0 ? "+" : ""}${s.avgR}R` : "–"}</dd></div>
            <div><dt className="text-xs text-muted">Total</dt><dd className={`price ${s.totalR >= 0 ? "text-long" : "text-short"}`}>{s.totalR > 0 ? "+" : ""}{s.totalR}R</dd></div>
          </dl>
        )}
      </div>

      {error && <p className="mt-4 text-sm text-short" role="alert">{error}</p>}

      {loading && (
        <p role="status" className={data ? "mt-4 text-sm text-muted" : "sr-only"}>
          {data ? "Updating…" : "Loading signals…"}
        </p>
      )}

      {loading && !data && (
        <div aria-hidden>
          <div className="mt-4 flex flex-col gap-2 md:hidden">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 w-full" />)}
          </div>
          <div className="mt-4 hidden flex-col gap-3 rounded-md border border-rule p-3 md:flex">
            <Skeleton className="h-4 w-full" />
            {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-5 w-full opacity-60" />)}
          </div>
        </div>
      )}

      {/* Phones: one card per signal, so the levels are visible without sideways scrolling. */}
      <ul className={`mt-4 flex flex-col gap-2 md:hidden ${loading && data ? "opacity-60" : ""}`}>
        {data?.signals.map((x) => {
          const buy = x.direction === "BUY";
          return (
            <li key={x.id} className="rounded-md border border-rule bg-panel p-3 text-sm">
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 font-medium ${buy ? "text-long" : "text-short"}`}>
                  <DirectionArrow buy={buy} />
                  {buy ? "Buy" : "Sell"}
                </span>
                <span className="font-semibold">{x.pair}</span>
                <span className="text-xs text-muted">{x.timeframe}</span>
                <span className="price ml-auto text-xs text-muted">{x.created_at.slice(0, 16).replace("T", " ")}</span>
              </div>
              <dl className="mt-2 grid grid-cols-4 gap-2">
                {[
                  ["Entry", x.entry],
                  ["Stop", x.stop_loss],
                  ["TP1", x.take_profit_1],
                  ["TP2", x.take_profit_2],
                ].map(([label, v]) => (
                  <div key={label as string}>
                    <dt className="text-xs text-muted">{label}</dt>
                    <dd className={`price ${label === "Entry" ? "text-entry" : ""}`}>{formatPrice(x.pair, v as number)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-2 flex items-baseline gap-2 text-xs">
                <span className={x.status === "sl" ? "text-short" : x.status.startsWith("tp") ? "text-long" : "text-muted"}>
                  {STATUS_TEXT[x.status]}{x.active && x.status === "tp1" ? " (running)" : ""}
                </span>
                <span className="price">{x.result_r !== null && !x.active ? `${x.result_r > 0 ? "+" : ""}${x.result_r}R` : ""}</span>
                <span className="ml-auto text-muted">
                  {STRATEGY_NAME[x.strategy]}, confidence {Math.round(x.confidence_score * 100)}%
                </span>
              </div>
            </li>
          );
        })}
        {data && data.signals.length === 0 && (
          <li className="rounded-md border border-dashed border-rule p-4 text-sm text-muted">{emptyText}</li>
        )}
      </ul>

      <div className={`mt-4 hidden overflow-x-auto rounded-md border border-rule md:block ${loading && data ? "opacity-60" : ""}`}>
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
                  {x.feed === "demo" && <span className="ml-1.5 rounded border border-rule px-1 text-xs text-muted">Demo</span>}
                </td>
                <td className={`px-3 py-2 font-medium ${x.direction === "BUY" ? "text-long" : "text-short"}`}><span className="inline-flex items-center gap-1.5"><DirectionArrow buy={x.direction === "BUY"} />{x.direction === "BUY" ? "Buy" : "Sell"}</span></td>
                <td className="px-3 py-2 text-muted" title={x.confidence_reason}>{STRATEGY_NAME[x.strategy]}, {setupText(x.setup)}</td>
                <td className="price px-3 py-2 text-right text-entry">{formatPrice(x.pair, x.entry)}</td>
                <td className="price px-3 py-2 text-right">{formatPrice(x.pair, x.stop_loss)}</td>
                <td className="price px-3 py-2 text-right">{formatPrice(x.pair, x.take_profit_1)}</td>
                <td className="price px-3 py-2 text-right">{formatPrice(x.pair, x.take_profit_2)}</td>
                <td className="price px-3 py-2 text-right">{Math.round(x.confidence_score * 100)}%</td>
                <td className={`px-3 py-2 ${x.status === "sl" ? "text-short" : x.status.startsWith("tp") ? "text-long" : "text-muted"}`}>
                  {STATUS_TEXT[x.status]}{x.active && x.status === "tp1" ? " (running)" : ""}
                </td>
                <td className="price px-3 py-2 text-right">{x.result_r !== null && !x.active ? `${x.result_r > 0 ? "+" : ""}${x.result_r}R` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.signals.length === 0 && (
          <p className="p-6 text-center text-sm text-muted">{emptyText}</p>
        )}
      </div>
    </div>
  );
}
