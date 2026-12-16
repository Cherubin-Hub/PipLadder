"use client";

import Link from "next/link";
import { DirectionArrow } from "@/components/DirectionMark";
import { formatPrice } from "@/lib/engine/pips";
import { useFx } from "@/lib/client/store";

interface Props {
  selected: string;
  onSelect(pair: string): void;
}

export function Watchlist({ selected, onSelect }: Props) {
  const pairs = useFx((s) => s.pairs);
  const signals = useFx((s) => s.signals);

  return (
    <nav aria-label="Watchlist" className="flex flex-col">
      <h2 className="px-3 pb-2 pt-3 text-sm font-semibold">Watchlist</h2>
      {pairs.length === 0 && (
        <p className="px-3 pb-3 text-sm text-muted">
          No pairs to watch. Pick some in{" "}
          <Link href="/settings" className="text-entry underline underline-offset-2">Settings</Link>.
        </p>
      )}
      <ul className="flex flex-row overflow-x-auto lg:flex-col">
        {pairs.map((p) => {
          const open = signals.find((s) => s.pair === p.pair && s.active);
          const delta = p.price !== null && p.prevClose !== null ? p.price - p.prevClose : 0;
          const isSel = p.pair === selected;
          return (
            <li key={p.pair} className="w-[210px] shrink-0 lg:w-auto">
              <button
                type="button"
                onClick={() => onSelect(p.pair)}
                aria-current={isSel ? "true" : undefined}
                className={`flex w-full flex-col gap-0.5 border-l-2 px-3 py-2 text-left ${isSel ? "border-entry bg-raised" : "border-transparent hover:bg-raised/60"}`}
              >
                <span className="flex items-center gap-2">
                  <span className="font-medium">{p.pair}</span>
                  {open && (
                    <span className={`inline-flex items-center gap-1 rounded px-1.5 text-xs font-semibold text-ink ${open.direction === "BUY" ? "bg-long" : "bg-short"}`}>
                      <DirectionArrow buy={open.direction === "BUY"} />
                      {open.direction === "BUY" ? "Buy" : "Sell"}
                    </span>
                  )}
                  <span className={`price ml-auto inline-flex items-center gap-1 text-sm ${delta > 0 ? "text-long" : delta < 0 ? "text-short" : ""}`}>
                    {delta !== 0 && <DirectionArrow buy={delta > 0} />}
                    {p.price !== null ? formatPrice(p.pair, p.price) : "–"}
                    {delta !== 0 && <span className="sr-only">{delta > 0 ? ", up since the last close" : ", down since the last close"}</span>}
                  </span>
                </span>
                <span className="truncate text-xs text-muted" title={p.lastEval?.result}>
                  {p.lastEval ? `Last bar: ${p.lastEval.result}` : "Waiting for the next bar close"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
