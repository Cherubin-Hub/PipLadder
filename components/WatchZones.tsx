"use client";

import { DirectionArrow } from "@/components/DirectionMark";
import Link from "next/link";
import { memo, useMemo, useState } from "react";
import { useFx } from "@/lib/client/store";
import { formatPrice, toPips } from "@/lib/engine/pips";
import type { ListedZone } from "@/lib/server/engine";

const TF_LABEL: Record<string, string> = { "1min": "1-minute", "5min": "5-minute", "15min": "15-minute", "30min": "30-minute", "1h": "1-hour", "4h": "4-hour", "1day": "daily" };

function since(listedAt: number, now: number) {
  const s = Math.max(0, now - listedAt);
  if (s < 3600) return `listed ${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 172800) return `listed ${Math.round(s / 3600)} h ago`;
  return `listed ${Math.round(s / 86400)} days ago`;
}

const ZoneRow = memo(function ZoneRow({ z, price, tf, now, selected, onSelect }: { z: ListedZone; price: number | null; tf: string; now: number; selected: boolean; onSelect(pair: string): void }) {
  const buy = z.direction === "BUY";
  const touched = price !== null && (buy ? price <= z.mid : price >= z.mid);
  const away = price !== null ? toPips(z.pair, Math.abs(price - z.mid)) : null;
  const f = (v: number) => formatPrice(z.pair, v);
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(z.pair)}
        aria-pressed={selected}
        className={`block w-full rounded-md border px-2.5 py-2 text-left transition-colors ${selected ? "border-entry/60 bg-raised/60" : "border-rule hover:border-rule-strong"}`}
      >
        <div className="flex items-center gap-2 text-xs">
          <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-px font-semibold ${buy ? "border-long/70 text-long" : "border-short/70 text-short"}`}>
            <DirectionArrow buy={buy} />
            {buy ? "Buy zone" : "Sell zone"}
          </span>
          <span className="text-sm font-semibold text-text">{z.pair}</span>
          <span className="text-muted">{z.kind === "fvg" ? "fair value gap" : "order block"}</span>
          <span className="ml-auto text-muted">{since(z.listedAt, now)}</span>
        </div>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span className="price text-[13px] text-text">{f(z.lo)} – {f(z.hi)}</span>
          <span className={`ml-auto text-xs ${touched ? "text-entry" : "text-muted"}`}>
            {touched ? "Price in zone now" : away !== null ? <><span className="price">{away.toFixed(1)}</span> pips away</> : null}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-body">
          {touched
            ? `Decided when this ${TF_LABEL[tf] ?? tf} candle closes: a ${buy ? "buy" : "sell"} signal if it closes ${buy ? "above" : "below"} ${f(z.closeBeyond)}.`
            : `A ${buy ? "buy" : "sell"} signal fires if a ${TF_LABEL[tf] ?? tf} candle reaches ${f(z.mid)} and closes ${buy ? "above" : "below"} ${f(z.closeBeyond)}.`}{" "}
          Stop would be near <span className="price">{f(z.stopIfTriggered)}</span>.
        </p>
      </button>
    </li>
  );
});

export function WatchZones({ selectedPair, onSelect }: { selectedPair: string | null; onSelect(pair: string): void }) {
  const pairs = useFx((s) => s.pairs);
  const strategy = useFx((s) => s.settings?.strategy);
  const tf = useFx((s) => s.settings?.timeframe ?? "1h");
  const now = useFx((s) => s.status?.clock ?? 0);
  const [open, setOpen] = useState(true);

  const zones = useMemo(() => {
    const price = new Map(pairs.map((p) => [p.pair, p.price]));
    return pairs
      .flatMap((p) => p.zones)
      .map((z) => ({ z, price: price.get(z.pair) ?? null }))
      .sort((a, b) => a.z.distanceAtr - b.z.distanceAtr);
  }, [pairs]);

  return (
    <section aria-label="Watch zones" className="border-b border-rule">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <h2 className="font-semibold">Watch zones</h2>
        {strategy === "smc" && <span className="text-xs text-muted">{zones.length} near price</span>}
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="ml-auto rounded border border-rule px-2 py-1 text-xs text-muted hover:text-text">
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
        <div className="px-3 pb-3">
          {strategy !== "smc" ? (
            <p className="rounded-md border border-dashed border-rule p-3 text-sm text-muted">
              Watch zones come from the Smart Money strategy. Switch to it in{" "}
              <Link href="/settings" className="text-entry underline underline-offset-2">Settings</Link> to see levels in advance.
            </p>
          ) : zones.length === 0 ? (
            <p className="rounded-md border border-dashed border-rule p-3 text-sm text-muted">
              No fresh zones near price right now. New ones appear after a break of structure.
            </p>
          ) : (
            <>
              <ul className="flex max-h-[300px] flex-col gap-2 overflow-y-auto">
                {zones.map(({ z, price }) => (
                  <ZoneRow key={z.key} z={z} price={price} tf={tf} now={now} selected={z.pair === selectedPair} onSelect={onSelect} />
                ))}
              </ul>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Levels to watch, not trades. In the 1-hour backtest about 1 in 5 zones became a signal, and nearly every signal came from a zone listed here first.
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
