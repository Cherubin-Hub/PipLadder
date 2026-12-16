"use client";

import { PRESETS, presetMatches, type Preset } from "@/lib/engine/presets";
import type { SessionName, Settings, StrategyId } from "@/lib/engine/schema";

const signedR = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}R`;

function hoursText(sessions: SessionName[]): string {
  if (sessions.length === 1 && sessions[0] === "overlap") return "London/New York overlap only";
  if ((["asia", "london", "newyork"] as const).every((x) => sessions.includes(x))) return "All sessions";
  const names: Record<SessionName, string> = { asia: "Asia", london: "London", newyork: "New York", overlap: "London/New York overlap" };
  const list = sessions.map((x) => names[x]);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0];
}

/**
 * Cards for the recommended setups. Choosing one only fills in the form; the parent decides
 * when to save. "In use" compares against the saved settings, "not saved yet" against the form.
 */
export function RecommendedSetups({
  form,
  saved,
  strategyName,
  onApply,
}: {
  form: Settings;
  saved: Settings | null;
  strategyName(id: StrategyId): string;
  onApply(p: Preset): void;
}) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {PRESETS.map((p) => {
          const inForm = presetMatches(p, form);
          const inUse = saved !== null && presetMatches(p, saved);
          const t = p.backtest;
          const headingId = `preset-${p.id}`;
          return (
            <article
              key={p.id}
              aria-labelledby={headingId}
              className={`flex flex-col rounded-md border p-3 ${inForm ? "border-entry bg-raised" : "border-rule"}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 id={headingId} className="font-medium">
                  {p.name}
                </h2>
                {inUse ? (
                  <span className="text-xs text-long">In use</span>
                ) : inForm ? (
                  <span className="text-xs text-entry">Selected, not saved yet</span>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-muted">{p.summary}</p>

              <dl className="mt-3 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted">Strategy</dt>
                <dd>
                  {strategyName(p.strategy)}, {p.timeframe}
                </dd>
                <dt className="text-muted">Hours</dt>
                <dd>{hoursText(p.sessions)}</dd>
                <dt className="text-muted">Stop</dt>
                <dd>
                  Structure + <span className="price">{p.risk.atrBuffer.toFixed(1)}</span> × ATR
                </dd>
                <dt className="text-muted">Targets</dt>
                <dd>
                  TP1 at <span className="price">{p.risk.rr1}R</span>, TP2 at <span className="price">{p.risk.rr2}R</span>
                </dd>
              </dl>

              <p className="mt-3 text-xs leading-relaxed text-body">{p.why}</p>
              <p className="mt-2 text-xs leading-relaxed text-body">
                <span className="text-muted">Best for: </span>
                {p.bestFor}
              </p>

              <p className="mt-3 border-t border-rule pt-2 text-xs leading-relaxed text-muted">
                Backtest, {t.period}: <span className="price text-body">{t.trades}</span> trades,{" "}
                <span className="price text-body">{Math.round(t.winRate * 100)}%</span> won, average{" "}
                <span className="price text-body">{signedR(t.avgR)}</span> per trade, biggest drop{" "}
                <span className="price text-body">{t.maxDrawdownR}R</span>.{" "}
                {t.halves.every((h) => h > 0) ? "Positive in both halves of the period." : "Not positive in both halves of the period."}
              </p>

              <div className="mt-auto pt-3">
                {inForm ? (
                  <p className="flex min-h-10 items-center text-sm text-muted">Filled in below</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => onApply(p)}
                    aria-label={`Use the ${p.name} setup`}
                    className="min-h-10 rounded border border-rule-strong px-3 text-sm hover:border-muted"
                  >
                    Use this setup
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <p className="mt-3 max-w-[75ch] text-xs leading-relaxed text-muted">
        Backtests ran the app&apos;s own rules on real prices for EUR/USD, GBP/USD, USD/JPY and XAU/USD, entering at the signal candle&apos;s close
        and paying an estimated spread. R is the amount risked on a trade. Past results do not predict future ones, and this is not financial advice.
      </p>
    </>
  );
}
