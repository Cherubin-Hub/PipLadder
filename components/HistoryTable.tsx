"use client";

import { DirectionArrow } from "@/components/DirectionMark";
import { useEffect, useState } from "react";
import { formatPrice } from "@/lib/engine/pips";
import type { Signal } from "@/lib/engine/schema";
import type { Stats } from "@/lib/engine/tracker";
import { STATUS_TEXT, STRATEGY_NAME, setupText } from "@/lib/client/labels";
import { HistorySkeleton } from "./LoadingSkeletons";
import { ui } from "@/lib/client/ui";

const STRATEGIES = [
  { id: "", label: "All strategies" },
  ...(Object.entries(STRATEGY_NAME) as [string, string][]).map(([id, label]) => ({ id, label })),
];
const STATUSES = [
  { id: "", label: "Any outcome" },
  { id: "pending", label: "Pending" },
  { id: "open", label: "Open" },
  { id: "tp1", label: "TP1 hit" },
  { id: "tp2", label: "TP2 hit" },
  { id: "sl", label: "Stopped out" },
  { id: "expired", label: "Expired" },
  { id: "cancelled", label: "Cancelled" },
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
  const filtered = pair !== "" || strategy !== "" || status !== "" || feed !== "twelvedata";
  const emptyText = filtered
    ? "No signals match these filters. Change a filter, or wait for the engine to find new signals."
    : "No live signals yet. The engine adds them here as it finds setups.";
  const outcomeTone = (x: Signal) => (x.status === "sl" ? "text-short" : x.status.startsWith("tp") ? "text-long" : "text-muted");
  const resultText = (x: Signal) => (x.result_r !== null && !x.active ? `${x.result_r > 0 ? "+" : ""}${x.result_r}R` : "–");
  const tiles = s
    ? [
        { label: "Signals", value: String(s.total), tone: "" },
        { label: "Win rate", value: s.winRate != null ? `${Math.round(s.winRate * 100)}%` : "–", tone: "" },
        { label: "Avg result", value: s.avgR != null ? `${s.avgR > 0 ? "+" : ""}${s.avgR}R` : "–", tone: s.avgR == null ? "" : s.avgR > 0 ? "text-long" : s.avgR < 0 ? "text-short" : "" },
        { label: "Total", value: `${s.totalR > 0 ? "+" : ""}${s.totalR}R`, tone: s.totalR > 0 ? "text-long" : s.totalR < 0 ? "text-short" : "" },
      ]
    : [];

  return (
    <div className={`${ui.page} max-w-6xl`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className={ui.title}>Signal history</h1>
        <button
          type="button"
          onClick={clearHistory}
          disabled={clearing || !data?.stats.total}
          className={`${ui.btnSecondary} hover:border-short hover:text-short`}
        >
          {clearing ? "Clearing…" : "Clear history"}
        </button>
      </div>
      <p className={ui.intro}>
        Every signal the engine produced, with its outcome. A signal counts as a win once TP1 is reached: half the position closes there, and the stop for the other half moves to entry.
        If the stop and a target fall inside the same bar, the stop is assumed to have hit first.
      </p>

      <section aria-label="Filters and results" className={`${ui.card} mt-5`}>
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-4">
          <label className="flex flex-col gap-1.5">
            <span className={ui.fieldLabel}>Pair</span>
            <select className={ui.field} value={pair} onChange={(e) => setPair(e.target.value)} aria-describedby={pairsError ? "pairs-error" : undefined}>
              <option value="">All pairs</option>
              {pairs.map((p) => <option key={p}>{p}</option>)}
            </select>
            {pairsError && <span id="pairs-error" className="text-xs text-short">Pair list unavailable; showing all pairs.</span>}
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={ui.fieldLabel}>Strategy</span>
            <select className={ui.field} value={strategy} onChange={(e) => setStrategy(e.target.value)}>
              {STRATEGIES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={ui.fieldLabel}>Source</span>
            <select className={ui.field} value={feed} onChange={(e) => setFeed(e.target.value)}>
              {SOURCES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={ui.fieldLabel}>Outcome</span>
            <select className={ui.field} value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUSES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
        </div>
        {s && (
          <dl className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
            {tiles.map((t) => (
              <div key={t.label} className={ui.tile}>
                <dt className={ui.tileLabel}>{t.label}</dt>
                <dd className={`${ui.tileValue} ${t.tone}`}>{t.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {error && <p className="mt-4 text-sm text-short" role="alert">{error}</p>}

      {loading && (
        <p role="status" className={data ? "mt-4 text-sm text-muted" : "sr-only"}>
          {data ? "Updating…" : "Loading signals…"}
        </p>
      )}

      {loading && !data && <HistorySkeleton />}

      {/* Phones: one card per signal, so the levels are visible without sideways scrolling. */}
      <ul className={`mt-4 flex flex-col gap-3 md:hidden ${loading && data ? "opacity-60" : ""}`}>
        {data?.signals.map((x) => {
          const buy = x.direction === "BUY";
          return (
            <li key={x.id} className={`${ui.card} text-sm`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold text-ink ${buy ? "bg-long" : "bg-short"}`}>
                  <DirectionArrow buy={buy} />
                  {buy ? "Buy" : "Sell"}
                </span>
                <span className="font-bold">{x.pair}</span>
                <span className="text-xs text-muted">{x.timeframe}</span>
                <span className="price ml-auto text-xs text-muted">{x.created_at.slice(0, 16).replace("T", " ")}</span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2">
                {[
                  ["Entry", x.entry],
                  ["Stop", x.stop_loss],
                  ["TP1", x.take_profit_1],
                  ["TP2", x.take_profit_2],
                ].map(([label, v]) => (
                  <div key={label as string} className="rounded-lg bg-raised px-3 py-2">
                    <dt className={`text-xs font-semibold ${label === "Entry" ? "text-entry" : label === "Stop" ? "text-short" : "text-long"}`}>{label}</dt>
                    <dd className={`price ${label === "Entry" ? "text-entry" : ""}`}>{formatPrice(x.pair, v as number)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
                <span className={`font-semibold ${outcomeTone(x)}`}>
                  {STATUS_TEXT[x.status]}{x.active && x.status === "tp1" ? " (running)" : ""}
                </span>
                <span className="price">{x.result_r !== null && !x.active ? resultText(x) : ""}</span>
                <span className="ml-auto text-muted">
                  {STRATEGY_NAME[x.strategy]}, confidence {Math.round(x.confidence_score * 100)}%
                </span>
              </div>
            </li>
          );
        })}
        {data && data.signals.length === 0 && <li className={ui.empty}>{emptyText}</li>}
      </ul>

      <div className={`mt-4 hidden overflow-x-auto rounded-xl border border-rule bg-panel md:block ${loading && data ? "opacity-60" : ""}`}>
        <table className="w-full min-w-[860px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-3 font-semibold">Time (UTC)</th>
              <th className="px-3 py-3 font-semibold">Pair</th>
              <th className="px-3 py-3 font-semibold">Side</th>
              <th className="px-3 py-3 font-semibold">Strategy</th>
              <th className="px-3 py-3 text-right font-semibold">Entry</th>
              <th className="px-3 py-3 text-right font-semibold">Stop</th>
              <th className="px-3 py-3 text-right font-semibold">TP1</th>
              <th className="px-3 py-3 text-right font-semibold">TP2</th>
              <th className="px-3 py-3 text-right font-semibold">Confidence</th>
              <th className="px-3 py-3 font-semibold">Outcome</th>
              <th className="px-4 py-3 text-right font-semibold">Result</th>
            </tr>
          </thead>
          <tbody>
            {data?.signals.map((x) => (
              <tr key={x.id} className="border-t border-rule align-top hover:bg-raised/60">
                <td className="price whitespace-nowrap px-4 py-2.5 text-muted">{x.created_at.slice(0, 16).replace("T", " ")}</td>
                <td className="px-3 py-2.5 font-semibold">
                  {x.pair} <span className="text-xs font-normal text-muted">{x.timeframe}</span>
                  {x.feed === "demo" && <span className="ml-1.5 rounded-full border border-rule-strong px-2 text-xs font-normal text-muted">Demo</span>}
                </td>
                <td className={`px-3 py-2.5 font-semibold ${x.direction === "BUY" ? "text-long" : "text-short"}`}><span className="inline-flex items-center gap-1.5"><DirectionArrow buy={x.direction === "BUY"} />{x.direction === "BUY" ? "Buy" : "Sell"}</span></td>
                <td className="px-3 py-2.5 text-muted" title={x.confidence_reason}>{STRATEGY_NAME[x.strategy]}, {setupText(x.setup)}</td>
                <td className="price px-3 py-2.5 text-right text-entry">{formatPrice(x.pair, x.entry)}</td>
                <td className="price px-3 py-2.5 text-right">{formatPrice(x.pair, x.stop_loss)}</td>
                <td className="price px-3 py-2.5 text-right">{formatPrice(x.pair, x.take_profit_1)}</td>
                <td className="price px-3 py-2.5 text-right">{formatPrice(x.pair, x.take_profit_2)}</td>
                <td className="price px-3 py-2.5 text-right">{Math.round(x.confidence_score * 100)}%</td>
                <td className={`px-3 py-2.5 ${outcomeTone(x)}`}>
                  {STATUS_TEXT[x.status]}{x.active && x.status === "tp1" ? " (running)" : ""}
                </td>
                <td className={`price px-4 py-2.5 text-right ${x.result_r == null || x.active ? "" : x.result_r > 0 ? "text-long" : x.result_r < 0 ? "text-short" : ""}`}>{resultText(x)}</td>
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
