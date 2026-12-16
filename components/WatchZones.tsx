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
  const tfName = TF_LABEL[tf] ?? tf;
  return (
    <li
        className={`relative rounded-md border border-l-[3px] px-3 py-2 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-entry ${buy ? "border-l-long" : "border-l-short"} ${selected ? "border-y-entry/60 border-r-entry/60 bg-raised/50" : "border-y-rule border-r-rule hover:border-y-rule-strong hover:border-r-rule-strong"}`}
    >
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1 text-[13px] font-semibold ${buy ? "text-long" : "text-short"}`}>
            <DirectionArrow buy={buy} />
            {buy ? "Buy zone" : "Sell zone"}
          </span>
          <span className="text-sm font-semibold text-text">{z.pair}</span>
          <span className={`ml-auto text-xs ${touched ? "font-medium text-entry" : "text-muted"}`}>
            {touched ? "Price in zone" : away !== null ? <><span className="price">{away.toFixed(1)}</span> pips away</> : null}
          </span>
        </div>

        <p className="price mt-1 text-base font-medium text-text">
          {f(z.lo)} <span className="text-muted">–</span> {f(z.hi)}
        </p>

        <dl className="mt-1.5 grid grid-cols-3 gap-2 text-xs">
          <div>
            <dt className="text-muted">{touched ? "Touched" : "Touch"}</dt>
            <dd className="price text-[13px] text-body">{f(z.mid)}</dd>
          </div>
          <div>
            <dt className="text-muted">Close {buy ? "above" : "below"}</dt>
            <dd className="price text-[13px] text-body">{f(z.closeBeyond)}</dd>
          </div>
          <div>
            <dt className="text-muted">Stop near</dt>
            <dd className="price text-[13px] text-body">{f(z.stopIfTriggered)}</dd>
          </div>
        </dl>

        <p className="mt-1.5 text-[11px] text-muted">
          {touched
            ? `Decided when this ${tfName} candle closes.`
            : `Fires if a ${tfName} candle touches the zone and closes ${buy ? "above" : "below"} the line.`}{" "}
          {z.kind === "fvg" ? "Fair value gap" : "Order block"}, {since(z.listedAt, now)}.
        </p>
        <button
          type="button"
          onClick={() => onSelect(z.pair)}
          aria-pressed={selected}
          aria-label={`Show ${z.pair} on the chart`}
          className="absolute inset-0 cursor-pointer rounded-md focus-visible:outline-none"
        />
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
    <section aria-label="Watch zones" className="border-rule lg:border-b">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <h2 className="font-semibold">Watch zones</h2>
        {strategy === "smc" && <span className="text-xs text-muted">{zones.length} near price</span>}
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="ml-auto min-h-10 rounded border border-rule px-3 text-xs text-muted hover:text-text lg:min-h-8">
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
              <ul className="flex flex-col gap-2 lg:max-h-[300px] lg:overflow-y-auto">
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
