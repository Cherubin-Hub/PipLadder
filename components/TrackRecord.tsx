"use client";

import { useFx } from "@/lib/client/store";

/** Results of the tracked signals: win rate, average R, closed and open counts. */
export function TrackRecord() {
  const stats = useFx((s) => s.stats);
  const avg = stats?.avgR ?? null;
  const tiles = [
    { label: "Win rate", value: stats?.winRate != null ? `${Math.round(stats.winRate * 100)}%` : "–", tone: "" },
    { label: "Avg result", value: avg != null ? `${avg > 0 ? "+" : ""}${avg}R` : "–", tone: avg == null ? "" : avg > 0 ? "text-long" : avg < 0 ? "text-short" : "" },
    { label: "Closed", value: stats ? String(stats.closed) : "–", tone: "" },
    { label: "Open", value: stats ? String(stats.open) : "–", tone: "" },
  ];
  return (
    <section aria-labelledby="track-record" className="rounded-xl border border-rule bg-panel p-4 sm:p-5">
      <h2 id="track-record" className="text-sm font-semibold text-muted">
        Track record
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-2">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-lg bg-raised px-3 py-3">
            <dt className="text-xs font-semibold text-muted">{t.label}</dt>
            <dd className={`price mt-1 text-2xl font-medium tracking-tight ${t.tone}`}>{t.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-muted">Counts every signal tracked here. Past results do not promise future ones.</p>
    </section>
  );
}
