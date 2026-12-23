"use client";

import { DirectionArrow } from "@/components/DirectionMark";
import { SignalNews } from "@/components/NewsNotice";
import { memo } from "react";
import { formatPrice, toPips } from "@/lib/engine/pips";
import type { Signal } from "@/lib/engine/schema";
import { STATUS_TEXT, STRATEGY_NAME, sessionText, setupText } from "@/lib/client/labels";

export function timeAgo(iso: string, now: number) {
  const s = Math.max(0, now - Date.parse(iso) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** What an active signal is doing now, in plain words. */
const ACTIVE_NOTE: Partial<Record<Signal["status"], string>> = {
  pending: "Waiting for price to reach the limit",
  open: "Filled, trade running",
  tp1: "TP1 hit: half closed, stop moved to entry",
};

/** Signals that wait for a 15-minute rejection candle before entering. */
function entryText(s: Signal): { label: string; note: string; order: string } {
  const note = s.active ? ACTIVE_NOTE[s.status] ?? STATUS_TEXT[s.status] : STATUS_TEXT[s.status];
  if (!s.confirm_tf) return { label: s.order === "limit" ? "Limit entry" : "Entry", note, order: s.order === "limit" ? "Limit order. " : "" };
  if (s.filled_at) return { label: "Entry", note, order: "Entered at the close of a 15-minute rejection candle. " };
  return {
    label: "50% level",
    note: s.active ? "No entry yet: waiting for a 15-minute candle to reject this level" : note,
    order: s.active ? "Levels are planned; the entry and targets are set when a 15-minute candle confirms. " : "Never confirmed, so no trade. ",
  };
}

const clamp = (v: number) => Math.min(100, Math.max(0, v));

/**
 * A bar from the stop (left) to TP2 (right), red up to the entry and green after it,
 * with a marker for the live price. Shown for active signals only.
 */
function Progress({ s, price }: { s: Signal; price: number }) {
  const span = s.take_profit_2 - s.stop_loss;
  const at = (v: number) => clamp(((v - s.stop_loss) / span) * 100);
  const entry = at(s.entry);
  const tp1 = at(s.take_profit_1);
  const now = at(price);
  const pips = toPips(s.pair, Math.abs(price - s.entry)).toFixed(1);
  const inFavour = (s.direction === "BUY") === price >= s.entry;
  return (
    <div className="mt-4">
      <div
        aria-hidden="true"
        className="relative h-2 rounded-full"
        style={{
          background: `linear-gradient(90deg, color-mix(in srgb, var(--color-short) 50%, transparent) 0 ${entry}%, color-mix(in srgb, var(--color-long) 50%, transparent) ${entry}% 100%)`,
        }}
      >
        <span className="absolute -top-0.5 h-3 w-0.5 rounded-full bg-entry" style={{ left: `calc(${entry}% - 1px)` }} />
        <span className="absolute -top-0.5 h-3 w-0.5 rounded-full bg-long" style={{ left: `calc(${tp1}% - 1px)` }} />
        <span className="absolute -top-1 h-4 w-4 rounded-full border-[3px] border-panel bg-text" style={{ left: `calc(${now}% - 8px)` }} />
      </div>
      <p className="mt-2 flex justify-between gap-2 text-xs text-muted">
        <span>Stop</span>
        <span className="text-center">
          Now <span className="price text-body">{formatPrice(s.pair, price)}</span>, {pips} pips {inFavour ? "in favour" : "against"}
        </span>
        <span>TP2</span>
      </p>
    </div>
  );
}

interface Props {
  signal: Signal;
  price: number | null;
  fresh: boolean;
  now: number;
}

/** The selected pair's signal, shown large: entry, stop and targets with pips and R, and the explanation. */
export const SignalCard = memo(function SignalCard({ signal: s, price, fresh, now }: Props) {
  const buy = s.direction === "BUY";
  const f = (v: number) => formatPrice(s.pair, v);
  const risk = Math.abs(s.entry - s.stop_loss);
  const r = (v: number) => (risk > 0 ? (Math.abs(v - s.entry) / risk).toFixed(1) : "–");
  const pips = (v: number) => toPips(s.pair, Math.abs(v - s.entry)).toFixed(1);
  const statusTone = s.status === "sl" ? "text-short" : s.status.startsWith("tp") ? "text-long" : "text-text";
  const entry = entryText(s);
  const levels = [
    { label: "Stop", tone: "text-short", v: s.stop_loss, sign: "−" },
    { label: "Target 1", tone: "text-long", v: s.take_profit_1, sign: "+" },
    { label: "Target 2", tone: "text-long", v: s.take_profit_2, sign: "+" },
  ];

  return (
    <article className="flex flex-col rounded-xl border border-rule bg-panel p-4 sm:p-5" aria-label={`${s.pair} ${buy ? "buy" : "sell"} signal`}>
      <p className="text-xs font-semibold text-muted">
        {s.active ? "Open signal" : "Latest signal"}, {timeAgo(s.created_at, now)}
      </p>

      <h2 className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xl font-extrabold tracking-tight sm:text-[28px]">
        <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold text-ink ${buy ? "bg-long" : "bg-short"} ${fresh ? "arrive" : ""}`}>
          <DirectionArrow buy={buy} />
          {buy ? "Buy" : "Sell"}
        </span>
        {s.pair}
        <span className="text-sm font-semibold text-muted">{s.timeframe}</span>
      </h2>
      <p className="mt-1 text-sm text-muted">
        {STRATEGY_NAME[s.strategy]}, {setupText(s.setup)} setup, {sessionText(s.session)}
      </p>

      <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-entry/25 bg-entry/[0.08] px-3.5 py-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-entry">{entry.label}</p>
          <p className="mt-0.5 text-xs text-muted">{entry.note}</p>
          {s.status === "pending" && s.valid_until && (
            <p className="mt-0.5 text-xs text-muted">
              Cancel if not {s.confirm_tf ? "confirmed" : "filled"} by{" "}
              {new Date(s.valid_until).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
            </p>
          )}
        </div>
        <p className="price text-xl font-medium text-entry sm:text-[22px]">{f(s.entry)}</p>
      </div>

      <SignalNews signal={s} />

      <dl className="mt-2 grid grid-cols-1 gap-2 min-[400px]:grid-cols-3">
        {levels.map((l) => (
          <div key={l.label} className="flex items-baseline justify-between gap-2 rounded-lg bg-raised px-3 py-2.5 min-[400px]:block">
            <dt className={`text-xs font-bold ${l.tone}`}>{l.label}</dt>
            <dd className="price text-base font-medium text-text">{f(l.v)}</dd>
            <dd className="text-xs text-muted">
              {l.sign}{pips(l.v)} pips, {r(l.v)}R
            </dd>
          </div>
        ))}
      </dl>

      {s.active && price !== null && <Progress s={s} price={price} />}

      <dl className="mt-4 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-xs">
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted">Reward:risk</dt>
          <dd className="price text-text">1:{s.rr_ratio}</dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted">Confidence</dt>
          <dd className="price text-text">{Math.round(s.confidence_score * 100)}%</dd>
        </div>
        {!s.active && (
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted">Result</dt>
            <dd className={statusTone}>
              {STATUS_TEXT[s.status]}
              {s.result_r !== null ? <span className="price"> {s.result_r > 0 ? "+" : ""}{s.result_r}R</span> : null}
            </dd>
          </div>
        )}
      </dl>

      <p className="mt-4 text-sm leading-relaxed text-body">{s.confidence_reason}</p>
      <p className="mt-2 text-xs text-muted">
        {entry.order}
        {s.reason_source === "template"
          ? "Rule-based explanation."
          : `Explanation written by ${s.reason_source === "gemini" ? "Gemini" : "Claude"}; levels computed by rules.`}
      </p>
    </article>
  );
});
