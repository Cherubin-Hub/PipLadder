"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fxStore, useFx } from "@/lib/client/store";
import { formatPrice } from "@/lib/engine/pips";
import { PriceChart } from "./PriceChart";
import { SignalCard } from "./SignalCard";
import { SignalRow } from "./SignalList";
import { TrackRecord } from "./TrackRecord";
import { DashboardSkeleton } from "./LoadingSkeletons";
import { StatusBar } from "./StatusBar";
import { Watchlist } from "./Watchlist";
import { WatchZones } from "./WatchZones";

// The chart and the signal card sit side by side from Tailwind's lg breakpoint.
const WIDE = "(min-width: 1024px)";

export function Dashboard() {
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
  const selectedPrice = selectedPair ? prices.get(selectedPair) ?? null : null;

  const list = useMemo(() => {
    const filtered = scope === "pair" ? signals.filter((s) => s.pair === selectedPair) : signals;
    return [...filtered.filter((s) => s.active), ...filtered.filter((s) => !s.active)].slice(0, 40);
  }, [signals, scope, selectedPair]);

  const focus =
    signals.find((s) => s.id === focusId && s.pair === selectedPair) ??
    signals.find((s) => s.pair === selectedPair && s.active) ??
    signals.find((s) => s.pair === selectedPair) ??
    null;

  const chartRef = useRef<HTMLElement>(null);
  // Below lg the chart sits above the lists, so bring it into view when a signal or zone is picked.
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

  if (!ready) return <DashboardSkeleton />;

  const activeCount = signals.filter((s) => s.active).length;
  // Screen readers hear new signals as they arrive (only ones that came in after the page loaded).
  const newest = signals.find((s) => s.active && !snapshotIds.has(s.id));
  const announcement = newest
    ? `New ${newest.direction === "BUY" ? "buy" : "sell"} signal on ${newest.pair}: entry ${formatPrice(newest.pair, newest.entry)}, stop ${formatPrice(newest.pair, newest.stop_loss)}, target 1 ${formatPrice(newest.pair, newest.take_profit_1)}.`
    : "";

  const empty = (
    <div className="flex flex-col justify-center rounded-xl border border-dashed border-rule p-5 text-sm text-muted">
      <h2 className="text-base font-bold text-text">No signal on {selectedPair} yet</h2>
      <p className="mt-2 leading-relaxed">
        The engine checks every pair when a bar closes. Signals only fire inside the sessions you enabled in Settings, and each
        pair&apos;s last result shows on its chip above.
      </p>
    </div>
  );

  return (
    <div className="flex flex-1 flex-col">
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      <StatusBar />
      <Watchlist selected={selectedPair ?? ""} onSelect={(p) => { setPair(p); setFocusId(null); }} />

      <div className="grid grid-cols-1 gap-4 px-3 sm:px-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(340px,1fr)]">
        <section
          ref={chartRef}
          className="flex min-h-[340px] scroll-mt-3 flex-col rounded-xl border border-rule bg-panel p-3 sm:min-h-[440px] sm:p-4"
          aria-label={`${selectedPair ?? "Price"} chart`}
        >
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-1 pb-2">
            <h1 className="text-2xl font-extrabold tracking-tight">{selectedPair}</h1>
            {selectedPrice !== null && selectedPair && <span className="price text-lg">{formatPrice(selectedPair, selectedPrice)}</span>}
            <span className="text-sm text-muted">
              {focus ? `Levels for the ${focus.active ? "open" : "latest"} ${focus.direction === "BUY" ? "buy" : "sell"} signal` : "No signal levels to show"}
            </span>
          </div>
          <div className="flex-1 overflow-hidden rounded-lg">{selectedPair && <PriceChart pair={selectedPair} focus={focus} zones={zones} />}</div>
        </section>

        {focus ? (
          <SignalCard
            signal={focus}
            price={prices.get(focus.pair) ?? null}
            fresh={!snapshotIds.has(focus.id) && focus.active}
            now={clock}
          />
        ) : (
          empty
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 px-3 pb-5 pt-4 sm:px-5 md:grid-cols-2 lg:grid-cols-3">
        <section aria-labelledby="signals-heading" className="flex flex-col rounded-xl border border-rule bg-panel p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <h2 id="signals-heading" className="text-sm font-semibold text-muted">Signals</h2>
            <span className="text-xs text-muted">{activeCount} open</span>
            <div className="ml-auto flex rounded-full border border-rule p-0.5 text-xs" role="group" aria-label="Show signals for">
              {(["all", "pair"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setScope(v)}
                  aria-pressed={scope === v}
                  className={`min-h-9 rounded-full px-3 font-semibold lg:min-h-7 ${scope === v ? "bg-text text-ink" : "text-muted hover:text-text"}`}
                >
                  {v === "all" ? "All pairs" : selectedPair}
                </button>
              ))}
            </div>
          </div>
          {list.length === 0 ? (
            <p className="mt-3 rounded-lg border border-dashed border-rule p-3 text-sm text-muted">
              {scope === "pair" && signals.length > 0 ? <>No signals on {selectedPair} yet. Choose All pairs to see the others.</> : <>No signals yet.</>}
            </p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2 lg:max-h-[420px] lg:overflow-y-auto">
              {list.map((s) => (
                <SignalRow
                  key={s.id}
                  signal={s}
                  selected={focus?.id === s.id}
                  fresh={!snapshotIds.has(s.id) && s.active}
                  now={clock}
                  onSelect={onSelect}
                />
              ))}
            </ul>
          )}
        </section>
        <WatchZones selectedPair={selectedPair} onSelect={(p) => { setPair(p); setFocusId(null); showChart(); }} />
        <TrackRecord />
      </div>
    </div>
  );
}
