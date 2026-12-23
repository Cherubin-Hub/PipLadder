"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { applyPreset, PRESETS, presetMatches, STYLE_NAME, type Preset, type PresetStyle } from "@/lib/engine/presets";
import type { SessionName, Settings, StrategyId } from "@/lib/engine/schema";
import { Skeleton } from "./Skeleton";
import { ui } from "@/lib/client/ui";

interface Meta {
  strategies: { id: StrategyId; name: string }[];
  hosted?: boolean;
}

const STYLE_HELP: Record<PresetStyle, string> = {
  intraday: "trades usually last hours",
  swing: "trades usually last days",
  position: "trades usually last weeks",
};

const TF_NAME: Record<string, string> = { "1h": "1-hour candles", "4h": "4-hour candles", "1day": "daily candles" };

const signedR = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}R`;

function hoursText(sessions: SessionName[]): string {
  if (sessions.length === 1 && sessions[0] === "overlap") return "London/New York overlap only";
  if ((["asia", "london", "newyork", "overlap"] as const).every((x) => sessions.includes(x))) return "All sessions";
  const names: Record<SessionName, string> = { asia: "Asia", london: "London", newyork: "New York", overlap: "London/New York overlap" };
  const list = sessions.map((x) => names[x]);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0];
}

async function getSettings(): Promise<Settings> {
  const r = await fetch("/api/settings");
  if (!r.ok) throw new Error(`The server returned an error (HTTP ${r.status}).`);
  return (await r.json()).settings as Settings;
}

/** Puts back what a setup changes (strategy, timeframe, hours, weekend rule, risk and strategy parameters), keeping the rest as it is now. */
function restoreSetup(now: Settings, before: Settings): Settings {
  return {
    ...now,
    strategy: before.strategy,
    timeframe: before.timeframe,
    sessions: [...before.sessions],
    blockWeekend: before.blockWeekend,
    risk: { ...before.risk },
    params: structuredClone(before.params),
  };
}

async function putSettings(next: Settings): Promise<Settings> {
  const r = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const issue = j.issues?.[0] as { message: string } | undefined;
    throw new Error(issue?.message ?? j.error ?? `The server returned an error (HTTP ${r.status}).`);
  }
  return j.settings as Settings;
}

/**
 * Recommended setups. Choosing one saves it at once (the same request as Settings' save
 * button), so Settings, the dashboard and the engine all pick it up; Undo puts back what was
 * saved before.
 */
export function SetupsPage() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loadTry, setLoadTry] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Id of the setup being saved, or "undo". */
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ kind: "ok" | "error"; text: string; undo?: Settings } | null>(null);
  const [style, setStyle] = useState<PresetStyle | "all">("all");
  const statusRef = useRef<HTMLParagraphElement>(null);

  // The clicked button is replaced ("In use") or removed (Undo) once saved, so move focus to the outcome.
  useEffect(() => {
    if (result) statusRef.current?.focus();
  }, [result]);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`The server returned an error (HTTP ${r.status}).`))))
      .then((j) => {
        setSaved(j.settings);
        setMeta(j.meta);
        setLoadError(null);
      })
      .catch((e: Error) => setLoadError(e.message === "Failed to fetch" ? "Could not reach the server. Check your connection." : e.message));
  }, [loadTry]);

  if (!saved || !meta) {
    return (
      <div className={`${ui.page} max-w-5xl`}>
        <h1 className={ui.title}>Recommended setups</h1>
        {loadError ? (
          <div role="alert" className={`${ui.alert} mt-4 max-w-md`}>
            <p className="text-sm text-body">Setups could not be loaded. {loadError}</p>
            <button
              type="button"
              onClick={() => {
                setLoadError(null);
                setLoadTry((n) => n + 1);
              }}
              className={`${ui.btnSecondary} mt-3`}
            >
              Try again
            </button>
          </div>
        ) : (
          <SetupsSkeleton />
        )}
      </div>
    );
  }

  const current = PRESETS.find((p) => presetMatches(p, saved));
  const strategyName = (id: StrategyId) => meta.strategies.find((x) => x.id === id)?.name ?? id;
  const styles = (Object.keys(STYLE_NAME) as PresetStyle[]).filter((k) => PRESETS.some((p) => p.style === k));
  const shown = PRESETS.filter((p) => style === "all" || p.style === style).sort(
    (a, b) => Number(!!a.comingSoon) - Number(!!b.comingSoon) || styles.indexOf(a.style) - styles.indexOf(b.style),
  );
  const savedNote = (them: boolean) =>
    meta.hosted ? `The next hourly scan uses ${them ? "them" : "it"}.` : `The engine restarted with ${them ? "them" : "it"}.`;

  const failed = (e: unknown) => ((e as Error).message === "Failed to fetch" ? "Could not reach the server. Check your connection." : (e as Error).message);

  async function use(p: Preset) {
    const keepUndo = result?.undo;
    setBusy(p.id);
    try {
      // Start from what is saved now, so changes made elsewhere since this page loaded are kept.
      const before = await getSettings();
      setSaved(await putSettings(applyPreset(before, p)));
      setResult({ kind: "ok", text: `Switched to ${p.name} and saved. ${savedNote(false)}`, undo: before });
    } catch (e) {
      setResult({ kind: "error", text: `${p.name} was not applied. ${failed(e)}`, undo: keepUndo });
    } finally {
      setBusy(null);
    }
  }

  async function undo(previous: Settings) {
    setBusy("undo");
    try {
      setSaved(await putSettings(restoreSetup(await getSettings(), previous)));
      setResult({ kind: "ok", text: `Your previous settings are back. ${savedNote(true)}` });
    } catch (e) {
      setResult({ kind: "error", text: `Could not undo. ${failed(e)}`, undo: previous });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={`${ui.page} max-w-5xl`}>
      <h1 className={ui.title}>Recommended setups</h1>
      <p className={ui.intro}>
        Ready-made combinations of strategy, timeframe, trading hours and risk rules, each tested on real prices. Choosing one saves it
        straight away and updates your Settings; past signals stay in History. To fine-tune any value afterwards, open{" "}
        <Link href="/settings" className={ui.link}>
          Settings
        </Link>
        .
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-rule bg-panel px-4 py-3 text-sm sm:px-5">
        <span className="inline-flex items-center gap-2 font-semibold text-muted">
          <span className="h-2 w-2 rounded-full bg-long" aria-hidden />
          In use now
        </span>
        {current ? (
          <span className="font-bold">{current.name}</span>
        ) : (
          <span>
            <span className="font-bold">Your own settings</span>
            <span className="text-muted">, changed in Settings and not one of the setups below</span>
          </span>
        )}
      </div>

      <details className="mt-3 rounded-xl border border-rule bg-panel px-4 text-sm sm:px-5">
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-body hover:text-text">How to read the test results</summary>
        <div className="max-w-[75ch] space-y-2 pb-4 text-xs leading-relaxed text-muted">
          <p>
            Every setup was run through the app&apos;s own rules on past prices for EUR/USD, GBP/USD, USD/JPY and XAU/USD,
            entering at the close of the signal candle, or at the limit price for setups that wait for a pullback, and paying
            an estimated spread. Half of each trade closes at TP1, then the stop for the other half moves to entry. Slippage and
            commission are not included.
          </p>
          <p>
            <span className="text-body">R</span> is the amount risked on one trade. An average of +0.20R means that, on average, each trade
            returned a fifth of what it risked. <span className="text-body">Won</span> is the share of trades that ended in profit; with
            targets at 1.5R or more, fewer than half can win and the result can still be positive.{" "}
            <span className="text-body">Biggest drop</span> is the deepest fall from a high point, the worst losing run you would have sat
            through.
          </p>
          <p>
            <span className="text-body">Both halves</span> means the test period was split in two and each half was positive on its own, so
            the result does not rest on one lucky stretch. Past results do not predict future ones, and this is not financial advice.
          </p>
        </div>
      </details>

      <div className={`${ui.pills} mt-5 w-fit`} role="group" aria-label="Show setups by trading style">
        {(["all", ...styles] as const).map((k) => {
          const on = style === k;
          const count = k === "all" ? PRESETS.length : PRESETS.filter((p) => p.style === k).length;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => setStyle(k)}
              className={`${ui.pill} px-3 sm:px-4 ${on ? ui.pillOn : ui.pillOff}`}
            >
              {k === "all" ? "All" : STYLE_NAME[k]} <span className={`price text-xs ${on ? "text-ink/60" : "text-muted"}`}>{count}</span>
            </button>
          );
        })}
      </div>
      {style !== "all" && <p className="mt-2 text-xs text-muted">{STYLE_NAME[style]}: {STYLE_HELP[style]}.</p>}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {shown.map((p) => {
          const inUse = presetMatches(p, saved);
          const locked = !!p.comingSoon;
          const t = p.backtest;
          const headingId = `setup-${p.id}`;
          return (
            <article
              key={p.id}
              aria-labelledby={headingId}
              className={`flex flex-col rounded-xl border p-4 sm:p-5 ${
                inUse ? "border-entry/70 bg-panel" : locked ? "border-rule bg-panel/50" : "border-rule bg-panel"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h2 id={headingId} className={`${ui.cardTitle} ${locked && !inUse ? "text-body" : ""}`}>
                  {p.name}
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  {locked && (
                    <span className="rounded-full border border-rule-strong bg-raised px-2 py-0.5 text-[11px] font-semibold tracking-wide text-muted">
                      COMING SOON
                    </span>
                  )}
                  <span className="rounded-full bg-raised px-2.5 py-0.5 text-xs font-semibold text-muted">{STYLE_NAME[p.style]}</span>
                </div>
              </div>
              <p className="mt-1 text-sm text-muted">{p.summary}</p>

              <dl className="mt-4 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg bg-raised px-3 py-3 text-xs">
                <dt className="text-muted">Strategy</dt>
                <dd>
                  {strategyName(p.strategy)}, {TF_NAME[p.timeframe] ?? p.timeframe}
                </dd>
                <dt className="text-muted">Hours</dt>
                <dd>
                  {hoursText(p.sessions)}
                  {p.blockWeekend === false ? ", weekends included" : ""}
                </dd>
                <dt className="text-muted">Stop</dt>
                <dd>
                  Structure + <span className="price">{p.risk.atrBuffer.toFixed(1)}</span> × ATR
                </dd>
                <dt className="text-muted">Targets</dt>
                <dd>
                  TP1 at <span className="price">{p.risk.rr1}R</span>, TP2 at <span className="price">{p.risk.rr2}R</span>
                </dd>
              </dl>

              <p className="mt-4 text-xs leading-relaxed text-body">{p.why}</p>
              <p className="mt-2 text-xs leading-relaxed text-body">
                <span className="text-muted">Best for: </span>
                {p.bestFor}
              </p>

              <p className="mt-4 border-t border-rule pt-3 text-xs leading-relaxed text-muted">
                Tested {t.period}: <span className="price text-body">{t.trades}</span> trades,{" "}
                <span className="price text-body">{Math.round(t.winRate * 100)}%</span> won, average{" "}
                <span className="price text-body">{signedR(t.avgR)}</span> per trade, biggest drop{" "}
                <span className="price text-body">{t.maxDrawdownR}R</span>.{" "}
                {t.halves.every((h) => h > 0) ? "Positive in both halves." : "Not positive in both halves."}
              </p>

              <div className="mt-auto pt-4">
                {inUse ? (
                  <p className="inline-flex min-h-10 items-center gap-2 rounded-full bg-long/10 px-4 text-sm font-bold text-long">
                    <span className="h-2 w-2 rounded-full bg-long" aria-hidden />
                    In use
                  </p>
                ) : locked ? (
                  <button
                    type="button"
                    disabled
                    aria-label={`${p.name} (coming soon)`}
                    className="min-h-10 cursor-not-allowed rounded-full border border-rule-strong bg-raised px-4 text-sm font-semibold text-muted opacity-75"
                  >
                    Coming soon
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => use(p)}
                    aria-label={`Use the ${p.name} setup`}
                    className={ui.btnPrimary}
                  >
                    {busy === p.id ? "Switching…" : "Use this setup"}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <div className={`${ui.actionBar} min-h-14`} aria-live="polite">
        {result ? (
          <>
            <p ref={statusRef} tabIndex={-1} className={`text-sm outline-none ${result.kind === "error" ? "text-short" : "text-long"}`}>
              {result.text}
            </p>
            {result.undo && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => undo(result.undo!)}
                className={ui.btnSecondary}
              >
                {busy === "undo" ? "Undoing…" : "Undo"}
              </button>
            )}
          </>
        ) : (
          <p className="text-sm text-muted">Choosing a setup saves it at once. You can undo it here.</p>
        )}
      </div>
    </div>
  );
}

function SetupsSkeleton() {
  return (
    <div aria-busy="true">
      <p role="status" className="sr-only">
        Loading setups…
      </p>
      <div className="mt-2 flex max-w-[75ch] flex-col gap-1.5">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
      <Skeleton className="mt-5 h-12 w-full rounded-xl" />
      <Skeleton className="mt-3 h-11 w-full rounded-xl" />
      <Skeleton className="mt-5 h-11 w-72 max-w-full rounded-full" />
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-xl border border-rule bg-panel p-4 sm:p-5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="mt-2 h-3 w-4/5" />
            <div className="mt-4 grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-2 rounded-lg border border-rule p-3">
              {[0, 1, 2, 3].map((j) => (
                <div key={j} className="contents">
                  <Skeleton className="h-3 w-14" />
                  <Skeleton className="h-3 w-40 max-w-full" />
                </div>
              ))}
            </div>
            <Skeleton className="mt-4 h-3 w-full" />
            <Skeleton className="mt-1.5 h-3 w-5/6" />
            <Skeleton className="mt-4 h-10 w-36 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
