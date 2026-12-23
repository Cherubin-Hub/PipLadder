"use client";

import Link from "next/link";
import { DirectionArrow } from "@/components/DirectionMark";
import { formatPrice } from "@/lib/engine/pips";
import { useFx } from "@/lib/client/store";

interface Props {
  selected: string;
  onSelect(pair: string): void;
}

/** The watched pairs as a row of chips: price, change since the last close, an open signal and the last bar's result. */
export function Watchlist({ selected, onSelect }: Props) {
  const pairs = useFx((s) => s.pairs);
  const signals = useFx((s) => s.signals);

  if (pairs.length === 0) {
    return (
      <p className="mx-3 mb-4 rounded-xl border border-dashed border-rule p-4 text-sm text-muted sm:mx-5">
        No pairs to watch. Pick some in{" "}
        <Link href="/settings" className="text-entry underline underline-offset-2">Settings</Link>.
      </p>
    );
  }

  return (
    <nav aria-label="Watchlist">
      <h2 className="sr-only">Watchlist</h2>
      {/* relative: keeps the screen-reader text inside this scroller, or it makes the whole page scroll sideways on phones. */}
      <ul className="relative flex gap-2 overflow-x-auto px-3 pb-4 pt-1 sm:px-5">
        {pairs.map((p) => {
          const open = signals.filter((s) => s.pair === p.pair && s.active);
          const first = open[0];
          const delta = p.price !== null && p.prevClose !== null ? p.price - p.prevClose : 0;
          const isSel = p.pair === selected;
          return (
            <li key={p.pair} className="w-[180px] shrink-0">
              <button
                type="button"
                onClick={() => onSelect(p.pair)}
                aria-current={isSel ? "true" : undefined}
                className={`flex h-full w-full flex-col gap-1 rounded-lg border px-3.5 py-2.5 text-left ${isSel ? "border-text bg-raised" : "border-rule bg-panel hover:border-rule-strong"}`}
              >
                <span className="flex items-center gap-2">
                  <span className="font-bold">{p.pair}</span>
                  {first && (
                    <span className={`ml-auto inline-flex items-center gap-1 rounded-full px-2 text-xs font-bold text-ink ${first.direction === "BUY" ? "bg-long" : "bg-short"}`}>
                      <DirectionArrow buy={first.direction === "BUY"} />
                      {first.direction === "BUY" ? "Buy" : "Sell"}
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-2 text-xs">
                  <span className={`price inline-flex items-center gap-1 text-sm ${delta > 0 ? "text-long" : delta < 0 ? "text-short" : "text-body"}`}>
                    {delta !== 0 && <DirectionArrow buy={delta > 0} />}
                    {p.price !== null ? formatPrice(p.pair, p.price) : "–"}
                    {delta !== 0 && <span className="sr-only">{delta > 0 ? ", up since the last close" : ", down since the last close"}</span>}
                  </span>
                  {open.length > 0 && <span className="ml-auto text-muted">{open.length} open</span>}
                </span>
                <span className="truncate text-xs text-muted" title={p.lastEval?.result}>
                  {p.lastEval ? p.lastEval.result : "Waiting for the next bar close"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
