"use client";

import { DirectionArrow } from "@/components/DirectionMark";
import { memo } from "react";
import { formatPrice, toPips } from "@/lib/engine/pips";
import type { Signal } from "@/lib/engine/schema";

const STRATEGY_NAME: Record<Signal["strategy"], string> = {
  "ema-rsi": "EMA cross + RSI",
  sr: "Support/resistance",
  smc: "Smart money",
};

const STATUS_TEXT: Record<Signal["status"], string> = {
  pending: "Pending",
  cancelled: "Cancelled",
  open: "Open",
  tp1: "TP1 hit",
  tp2: "TP2 hit",
  sl: "Stopped out",
  expired: "Expired",
};

function timeAgo(iso: string, now: number) {
  const s = Math.max(0, now - Date.parse(iso) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** The ladder: TP2, TP1, entry and SL drawn to scale, with the live price as a marker. */
function Ladder({ s, price }: { s: Signal; price: number | null }) {
  const buy = s.direction === "BUY";
  const vals = [s.take_profit_2, s.take_profit_1, s.entry, s.stop_loss, ...(price !== null ? [price] : [])];
  const hi = Math.max(...vals);
  const lo = Math.min(...vals);
  const span = hi - lo || 1;
  const y = (v: number) => 6 + ((hi - v) / span) * 128; // 6..134 inside 140px
  const rungs = [
    { label: "TP2", v: s.take_profit_2, color: "var(--color-long)", faint: true },
    { label: "TP1", v: s.take_profit_1, color: "var(--color-long)", faint: false },
    { label: "Entry", v: s.entry, color: "var(--color-entry)", faint: false },
    { label: "SL", v: s.stop_loss, color: "var(--color-short)", faint: false },
  ];
  const zoneTop = buy ? y(s.take_profit_2) : y(s.entry);
  const zoneBottom = buy ? y(s.entry) : y(s.take_profit_2);
  const riskTop = buy ? y(s.entry) : y(s.stop_loss);
  const riskBottom = buy ? y(s.stop_loss) : y(s.entry);

  return (
    <div className="relative h-[140px] w-full" role="img" aria-label={`Levels: take profit 2 ${formatPrice(s.pair, s.take_profit_2)}, take profit 1 ${formatPrice(s.pair, s.take_profit_1)}, entry ${formatPrice(s.pair, s.entry)}, stop loss ${formatPrice(s.pair, s.stop_loss)}`}>
      {/* reward / risk bands on the spine */}
      <div className="absolute left-0 w-1.5 rounded-sm bg-long/35" style={{ top: zoneTop, height: Math.max(1, zoneBottom - zoneTop) }} />
      <div className="absolute left-0 w-1.5 rounded-sm bg-short/45" style={{ top: riskTop, height: Math.max(1, riskBottom - riskTop) }} />
      {rungs.map((r) => (
        <div key={r.label} className="absolute left-3 right-0 flex -translate-y-1/2 items-center gap-2 text-xs" style={{ top: y(r.v) }}>
          <span className="h-px flex-none" style={{ width: 22, background: r.color, opacity: r.faint ? 0.6 : 1 }} />
          <span className="w-10 text-muted">{r.label}</span>
          <span className="price text-[13px]" style={{ color: r.label === "Entry" ? r.color : undefined }}>
            {formatPrice(s.pair, r.v)}
          </span>
          {r.label !== "Entry" && (
            <span className="ml-auto text-muted price">
              {toPips(s.pair, Math.abs(r.v - s.entry)).toFixed(1)}p
            </span>
          )}
        </div>
      ))}
      {price !== null && s.active && (
        <div className="absolute left-0 flex -translate-y-1/2 items-center" style={{ top: y(price) }} title={`Now ${formatPrice(s.pair, price)}`}>
          <span className="block h-0 w-0 border-y-[5px] border-l-[8px] border-y-transparent border-l-text" />
        </div>
      )}
    </div>
  );
}

interface Props {
  signal: Signal;
  price: number | null;
  selected: boolean;
  fresh: boolean;
  now: number;
  onSelect(id: string): void;
}

export const SignalCard = memo(function SignalCard({ signal: s, price, selected, fresh, now, onSelect }: Props) {
  const buy = s.direction === "BUY";
  const closed = !s.active;
  return (
    <article
      className={`rounded-md border bg-panel p-3 transition-colors ${selected ? "border-entry/70" : "border-rule hover:border-rule-strong"} ${closed ? "opacity-70" : ""}`}
    >
      <button type="button" onClick={() => onSelect(s.id)} className="block w-full text-left" aria-pressed={selected}>
        <header className="mb-2 flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-sm font-semibold ${buy ? "bg-long text-ink" : "bg-short text-ink"} ${fresh ? "arrive" : ""}`}
          >
            <DirectionArrow buy={buy} />
            {buy ? "Buy" : "Sell"}
          </span>
          <span className="font-semibold">{s.pair}</span>
          <span className="text-xs text-muted">{s.timeframe}</span>
          <span className="ml-auto text-xs text-muted">{timeAgo(s.created_at, now)}</span>
        </header>

        <Ladder s={s} price={price} />

        <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
          <div>
            <dt className="text-muted">Reward:risk</dt>
            <dd className="price text-sm">1:{s.rr_ratio}</dd>
          </div>
          <div>
            <dt className="text-muted">Confidence</dt>
            <dd className="flex items-center gap-1.5">
              <span className="price text-sm">{Math.round(s.confidence_score * 100)}</span>
              <span className="h-1 flex-1 rounded bg-rule">
                <span className="block h-1 rounded bg-entry" style={{ width: `${s.confidence_score * 100}%` }} />
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-muted">Status</dt>
            <dd className={`text-sm ${s.status === "sl" ? "text-short" : s.status.startsWith("tp") ? "text-long" : ""}`}>
              {STATUS_TEXT[s.status]}
              {s.result_r !== null && !s.active ? <span className="price"> {s.result_r > 0 ? "+" : ""}{s.result_r}R</span> : null}
            </dd>
          </div>
        </dl>
      </button>

      <p className="mt-2 border-t border-rule pt-2 text-[13px] leading-relaxed text-body">
        {s.confidence_reason}
      </p>
      <p className="mt-1 text-[11px] text-muted">
        {STRATEGY_NAME[s.strategy]}, {s.setup.replace("-", " ")} setup, {s.session.replaceAll("-", " ")}.{" "}
        {s.reason_source === "template"
          ? "Rule-based explanation."
          : `Explanation written by ${s.reason_source === "gemini" ? "Gemini" : "Claude"}; levels computed by rules.`}
      </p>
    </article>
  );
});
