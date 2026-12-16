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

type Row = { key: string; label: string; v: number; tone: "long" | "short" | "entry" | "now" };

/**
 * The levels as rows sorted by price, highest first, so they stack the same way as on the chart.
 * The live price slots in as its own "Now" row, which shows where the market sits between the levels.
 */
function Levels({ s, price }: { s: Signal; price: number | null }) {
  const rows: Row[] = [
    { key: "tp2", label: "TP2", v: s.take_profit_2, tone: "long" },
    { key: "tp1", label: "TP1", v: s.take_profit_1, tone: "long" },
    { key: "entry", label: "Entry", v: s.entry, tone: "entry" },
    { key: "sl", label: "Stop", v: s.stop_loss, tone: "short" },
  ];
  if (price !== null && s.active) rows.push({ key: "now", label: "Now", v: price, tone: "now" });
  rows.sort((a, b) => b.v - a.v);
  const f = (v: number) => formatPrice(s.pair, v);

  return (
    <table
      className="w-full border-collapse"
      aria-label={`Levels: take profit 2 ${f(s.take_profit_2)}, take profit 1 ${f(s.take_profit_1)}, entry ${f(s.entry)}, stop loss ${f(s.stop_loss)}`}
    >
      <tbody>
        {rows.map((r) => {
          const now = r.tone === "now";
          const entry = r.tone === "entry";
          return (
            <tr key={r.key} className={now ? "text-muted" : entry ? "bg-entry/10" : ""}>
              <th scope="row" className="w-16 py-1 pl-2 text-left text-xs font-normal">
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`h-3 w-[3px] rounded-sm ${r.tone === "long" ? "bg-long" : r.tone === "short" ? "bg-short" : entry ? "bg-entry" : "bg-transparent"}`}
                  />
                  <span className={entry ? "text-entry" : "text-muted"}>{r.label}</span>
                </span>
              </th>
              <td className={`price py-1 ${now ? "text-[13px]" : "text-base font-medium"} ${entry ? "text-entry" : now ? "" : "text-text"}`}>
                {f(r.v)}
              </td>
              <td className="price py-1 pr-2 text-right text-xs text-muted">
                {r.key === "entry"
                  ? ""
                  : `${toPips(s.pair, Math.abs(r.v - s.entry)).toFixed(1)} pips${now ? ((s.direction === "BUY") === r.v >= s.entry ? " in favour" : " against") : ""}`}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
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
  const statusTone = s.status === "sl" ? "text-short" : s.status.startsWith("tp") ? "text-long" : "text-text";
  return (
    <article
      className={`relative rounded-md border border-l-[3px] bg-panel transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-entry ${buy ? "border-l-long" : "border-l-short"} ${selected ? "border-y-entry/60 border-r-entry/60" : "border-y-rule border-r-rule hover:border-y-rule-strong hover:border-r-rule-strong"} ${closed ? "opacity-70" : ""}`}
    >
      <div className="px-3 pb-2 pt-3">
        <header className="mb-2 flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[13px] font-semibold text-ink ${buy ? "bg-long" : "bg-short"} ${fresh ? "arrive" : ""}`}
          >
            <DirectionArrow buy={buy} />
            {buy ? "Buy" : "Sell"}
          </span>
          <span className="text-base font-semibold">{s.pair}</span>
          <span className="text-xs text-muted">{s.timeframe}</span>
          <span className="ml-auto text-xs text-muted">{timeAgo(s.created_at, now)}</span>
        </header>

        <Levels s={s} price={price} />

        <dl className="mt-2 flex items-baseline gap-4 text-xs">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted">Reward:risk</dt>
            <dd className="price text-text">1:{s.rr_ratio}</dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted">Confidence</dt>
            <dd className="price text-text">{Math.round(s.confidence_score * 100)}%</dd>
          </div>
          <div className="ml-auto flex items-baseline gap-1.5">
            <dt className="sr-only">Status</dt>
            <dd className={statusTone}>
              {STATUS_TEXT[s.status]}
              {s.result_r !== null && !s.active ? <span className="price"> {s.result_r > 0 ? "+" : ""}{s.result_r}R</span> : null}
            </dd>
          </div>
        </dl>
      </div>

      <div className="border-t border-rule px-3 py-2">
        <p className={`text-[13px] leading-relaxed text-body ${selected ? "" : "line-clamp-3"}`}>{s.confidence_reason}</p>
        <p className="mt-1 text-[11px] text-muted">
          {STRATEGY_NAME[s.strategy]}, {s.setup.replace("-", " ")} setup, {s.session.replaceAll("-", " ")}.{" "}
          {s.reason_source === "template"
            ? "Rule-based explanation."
            : `Explanation written by ${s.reason_source === "gemini" ? "Gemini" : "Claude"}; levels computed by rules.`}
        </p>
      </div>

      {/* One small, valid button covering the card: a click anywhere selects it, and screen readers
          hear a short label followed by the card's content as ordinary text. */}
      <button
        type="button"
        onClick={() => onSelect(s.id)}
        aria-pressed={selected}
        aria-label={`Show the ${s.pair} ${buy ? "buy" : "sell"} signal on the chart`}
        className="absolute inset-0 cursor-pointer rounded-md focus-visible:outline-none"
      />
    </article>
  );
});
