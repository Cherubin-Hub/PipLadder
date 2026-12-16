"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { fxStore, useFx } from "@/lib/client/store";
import { formatPrice } from "@/lib/engine/pips";
import { PriceChart } from "./PriceChart";
import { SignalCard } from "./SignalCard";
import { Skeleton } from "./Skeleton";
import { StatusBar } from "./StatusBar";
import { Watchlist } from "./Watchlist";
import { WatchZones } from "./WatchZones";

// The three-column layout starts at Tailwind's lg breakpoint.
const WIDE = "(min-width: 1024px)";
function subscribeWide(onChange: () => void) {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

export function Dashboard() {
  // Phones and tablets list signals before watch zones. Rendering in that order (rather than CSS `order`)
  // keeps keyboard and screen-reader order the same as what is on screen.
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);
  useEffect(() => fxStore.connect(), []);
  const ready = useFx((s) => s.ready);
  const loadError = useFx((s) => s.loadError);
  const pairs = useFx((s) => s.pairs);
  const signals = useFx((s) => s.signals);
  const clock = useFx((s) => s.status?.clock ?? 0);
  const [pair, setPair] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [scope, setScope] = useState<"all" | "pair">("all");

  // Only signals that arrived live (not in the snapshot) get the one-time pulse.
  const snapshotIds = useFx((s) => s.snapshotIds);

  const selectedPair = pair && pairs.some((p) => p.pair === pair) ? pair : pairs[0]?.pair ?? null;
  const zones = useMemo(() => pairs.find((p) => p.pair === selectedPair)?.zones ?? [], [pairs, selectedPair]);
  const prices = useMemo(() => new Map(pairs.map((p) => [p.pair, p.price])), [pairs]);

  const list = useMemo(() => {
    const filtered = scope === "pair" ? signals.filter((s) => s.pair === selectedPair) : signals;
    return [...filtered.filter((s) => s.active), ...filtered.filter((s) => !s.active)].slice(0, 40);
  }, [signals, scope, selectedPair]);

  const focus =
    signals.find((s) => s.id === focusId && s.pair === selectedPair) ??
    signals.find((s) => s.pair === selectedPair && s.active) ??
    null;

  const chartRef = useRef<HTMLElement>(null);
  // Below lg the chart sits above the lists, so bring it into view when a card or zone is picked.
  const showChart = useCallback(() => {
    if (window.matchMedia(WIDE).matches) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    chartRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  }, []);

  const onSelect = useCallback(
    (id: string) => {
      const s = fxStore.get().signals.find((x) => x.id === id);
      if (!s) return;
      setPair(s.pair);
      setFocusId(id);
      showChart();
    },
    [showChart],
  );

  if (!ready && loadError) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div role="alert" className="max-w-md rounded-md border border-short/60 bg-panel p-4">
          <h1 className="font-semibold">Can&apos;t load the dashboard</h1>
          <p className="mt-1 text-sm text-body">{loadError.message} Pip Ladder keeps retrying on its own.</p>
          <button type="button" onClick={() => fxStore.retryNow()} className="mt-3 min-h-10 rounded border border-rule px-3 text-sm hover:border-muted">
            Try again now
          </button>
        </div>
      </div>
    );
  }

  if (!ready) {
    // Same three columns as the loaded dashboard, so nothing jumps when data arrives.
    return (
      <div className="flex flex-1 flex-col" aria-busy="true">
        <p role="status" className="sr-only">Loading the dashboard…</p>
        <div className="flex gap-4 border-b border-rule px-3 py-3 sm:px-4">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="hidden h-4 w-40 sm:block" />
        </div>
        <div className="grid flex-1 grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)_380px]">
          <div className="flex gap-2 overflow-hidden border-b border-rule p-3 lg:flex-col lg:border-b-0 lg:border-r">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-[190px] shrink-0 lg:w-full" />)}
          </div>
          <div className="flex min-h-[340px] flex-col gap-3 px-3 py-3 sm:min-h-[420px] sm:px-4">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="min-h-[280px] flex-1" />
          </div>
          <div className="flex flex-col gap-2 border-t border-rule p-3 lg:border-l lg:border-t-0">
            <Skeleton className="h-5 w-24" />
            {[0, 1].map((i) => <Skeleton key={i} className="h-40 w-full" />)}
          </div>
        </div>
      </div>
    );
  }

  const activeCount = signals.filter((s) => s.active).length;
  // Screen readers hear new signals as they arrive (only ones that came in after the page loaded).
  const newest = signals.find((s) => s.active && !snapshotIds.has(s.id));
  const announcement = newest
    ? `New ${newest.direction === "BUY" ? "buy" : "sell"} signal on ${newest.pair}: entry ${formatPrice(newest.pair, newest.entry)}, stop ${formatPrice(newest.pair, newest.stop_loss)}, target 1 ${formatPrice(newest.pair, newest.take_profit_1)}.`
    : "";

  const zonesPanel = <WatchZones selectedPair={selectedPair} onSelect={(p) => { setPair(p); setFocusId(null); showChart(); }} />;

  return (
    <div className="flex flex-1 flex-col">
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      <StatusBar />
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)_380px]">
        <aside className="border-b border-rule lg:border-b-0 lg:border-r">
          <Watchlist selected={selectedPair ?? ""} onSelect={(p) => { setPair(p); setFocusId(null); }} />
        </aside>

        <section ref={chartRef} className="flex min-h-[340px] scroll-mt-2 flex-col sm:min-h-[420px]" aria-label={`${selectedPair ?? "Price"} chart`}>
          <div className="flex items-baseline gap-3 px-3 pb-1 pt-3 sm:px-4">
            <h1 className="text-lg font-semibold tracking-tight">{selectedPair}</h1>
            {focus ? (
              <span className="text-sm text-muted">
                Showing levels for the {focus.active ? "open" : "selected"} {focus.direction === "BUY" ? "buy" : "sell"} signal
              </span>
            ) : (
              <span className="text-sm text-muted">No open signal on this pair</span>
            )}
          </div>
          <div className="flex-1">{selectedPair && <PriceChart pair={selectedPair} focus={focus} zones={zones} />}</div>
        </section>

        <aside className="flex flex-col border-t lg:max-h-[calc(100vh-120px)] border-rule lg:border-l lg:border-t-0" aria-label="Watch zones and signals">
          {wide && zonesPanel}
          <div className="flex items-center gap-2 px-3 pb-2 pt-3">
            <h2 className="text-sm font-semibold">Signals</h2>
            <span className="text-xs text-muted">{activeCount} open</span>
            <div className="ml-auto flex rounded border border-rule text-xs" role="group" aria-label="Show signals for">
              {(["all", "pair"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setScope(v)}
                  aria-pressed={scope === v}
                  className={`min-h-10 px-3 lg:min-h-8 ${scope === v ? "bg-raised text-text" : "text-muted hover:text-text"}`}
                >
                  {v === "all" ? "All pairs" : selectedPair}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-1 flex-col gap-2 px-3 pb-3 lg:overflow-y-auto">
            {list.length === 0 ? (
              <p className="rounded-md border border-dashed border-rule p-4 text-sm text-muted">
                {scope === "pair" && signals.length > 0 ? (
                  <>No signals on {selectedPair} yet. Choose All pairs to see the others.</>
                ) : (
                  <>
                    No signals yet. The engine checks every pair when a bar closes; each pair&apos;s last result shows in the watchlist.
                    Signals only fire inside the sessions you enabled in Settings.
                  </>
                )}
              </p>
            ) : (
              list.map((s) => (
                <SignalCard
                  key={s.id}
                  signal={s}
                  price={prices.get(s.pair) ?? null}
                  selected={focus?.id === s.id}
                  fresh={!snapshotIds.has(s.id) && s.active}
                  now={clock}
                  onSelect={onSelect}
                />
              ))
            )}
          </div>
          {!wide && <div className="border-t border-rule">{zonesPanel}</div>}
        </aside>
      </div>
    </div>
  );
}
