"use client";

import { memo } from "react";
import { DirectionArrow } from "@/components/DirectionMark";
import { timeAgo } from "@/components/SignalCard";
import { formatPrice } from "@/lib/engine/pips";
import type { Signal } from "@/lib/engine/schema";
import { STATUS_TEXT } from "@/lib/client/labels";

interface RowProps {
  signal: Signal;
  selected: boolean;
  fresh: boolean;
  now: number;
  onSelect(id: string): void;
}

/** One signal as a compact row: direction, pair, status and result. Picking it shows it large above. */
export const SignalRow = memo(function SignalRow({ signal: s, selected, fresh, now, onSelect }: RowProps) {
  const buy = s.direction === "BUY";
  const tone = s.status === "sl" ? "text-short" : s.status.startsWith("tp") ? "text-long" : s.active ? "text-entry" : "text-muted";
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(s.id)}
        aria-pressed={selected}
        className={`grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 rounded-lg border px-3 py-2.5 text-left ${selected ? "border-entry/60 bg-raised" : "border-transparent bg-raised hover:border-rule-strong"}`}
      >
        <span className="flex items-center gap-2 font-bold">
          {s.pair}
          <span className={`inline-flex items-center gap-1 text-sm ${buy ? "text-long" : "text-short"} ${fresh ? "arrive rounded-full" : ""}`}>
            <DirectionArrow buy={buy} />
            {buy ? "Buy" : "Sell"}
          </span>
          <span className="text-xs font-normal text-muted">{s.timeframe}</span>
        </span>
        <span className={`price text-right text-sm font-medium ${tone}`}>
          {s.result_r !== null && !s.active ? `${s.result_r > 0 ? "+" : ""}${s.result_r}R` : formatPrice(s.pair, s.entry)}
        </span>
        <span className="text-xs text-muted">{STATUS_TEXT[s.status]}</span>
        <span className="text-right text-xs text-muted">{timeAgo(s.created_at, now)}</span>
      </button>
    </li>
  );
});
