"use client";

import { SettingsSkeleton } from "./LoadingSkeletons";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { PRESETS, presetMatches } from "@/lib/engine/presets";
import type { ParamField } from "@/lib/engine/strategies";
import type { SessionName, Settings, StrategyId } from "@/lib/engine/schema";
import { TIMEFRAMES } from "@/lib/engine/types";

interface Meta {
  strategies: { id: StrategyId; name: string; summary: string; fields: ParamField[] }[];
  pairs: string[];
  hasTwelveDataKey: boolean;
  hasAnthropicKey: boolean;
  hasGeminiKey: boolean;
  hosted?: boolean;
}

const SESSION_LABEL: Record<SessionName, string> = {
  asia: "Asia (Tokyo 09:00–18:00)",
  london: "London (07:00–16:00 London time)",
  newyork: "New York (08:00–17:00 New York time)",
  overlap: "London/New York overlap only",
};

const RISK_FIELDS: { key: keyof Settings["risk"]; label: string; help: string; step: number; min: number; max: number }[] = [
  { key: "atrPeriod", label: "ATR period", help: "Bars used to measure volatility", step: 1, min: 5, max: 50 },
  { key: "atrBuffer", label: "Stop buffer (×ATR)", help: "Added beyond the structure level", step: 0.1, min: 0, max: 5 },
  { key: "rr1", label: "TP1 reward:risk", help: "TP1 distance as a multiple of risk", step: 0.1, min: 0.5, max: 10 },
  { key: "rr2", label: "TP2 reward:risk", help: "Must be at least TP1", step: 0.1, min: 0.5, max: 20 },
  { key: "maxSpreadPctOfRisk", label: "Max spread (% of risk)", help: "Rejects stops too tight for the spread", step: 1, min: 1, max: 100 },
  { key: "expiryBars", label: "Expire after (bars)", help: "Open signals close at market after this", step: 1, min: 4, max: 500 },
];

const input = "w-full rounded border border-control bg-ink px-2 py-1.5 text-sm price hover:border-muted";

export function SettingsForm() {
  const [s, setS] = useState<Settings | null>(null);
  /** What the server has: compared with the form to show unsaved changes. */
  const [saved, setSaved] = useState<Settings | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [loadTry, setLoadTry] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`The server returned an error (HTTP ${r.status}).`))))
      .then((j) => {
        setS(j.settings);
        setSaved(j.settings);
        setMeta(j.meta);
        setLoadError(null);
      })
      .catch((e: Error) => setLoadError(e.message === "Failed to fetch" ? "Could not reach the server. Check your connection." : e.message));
  }, [loadTry]);

  if (!s || !meta) {
    return (
      <div className="mx-auto w-full max-w-4xl px-3 py-6 sm:px-4">
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
        {loadError ? (
          <div role="alert" className="mt-4 max-w-md rounded-md border border-short/60 bg-panel p-4">
            <p className="text-sm text-body">Settings could not be loaded. {loadError}</p>
            <button
              type="button"
              onClick={() => {
                setLoadError(null);
                setLoadTry((n) => n + 1);
              }}
              className="mt-3 min-h-10 rounded border border-rule px-3 text-sm hover:border-muted"
            >
              Try again
            </button>
          </div>
        ) : (
          <SettingsSkeleton />
        )}
      </div>
    );
  }

  const loadedMeta = meta;
  const patch = (p: Partial<Settings>) => {
    setS({ ...s, ...p });
    setMsg(null);
  };
  const setParam = (id: StrategyId, key: string, v: number | boolean) =>
    patch({ params: { ...s.params, [id]: { ...s.params[id], [key]: v } } });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
      const j = await r.json();
      if (!r.ok) {
        const issue = j.issues?.[0] as { path: (string | number)[]; message: string } | undefined;
        throw new Error(issue ? `${fieldName(issue.path, loadedMeta)}: ${issue.message}` : j.error);
      }
      setS(j.settings);
      setSaved(j.settings);
      setMsg({
        kind: "ok",
        text: loadedMeta.hosted
          ? "Settings saved. The next hourly scan will use them."
          : "Settings saved. The engine restarted and is reloading market data.",
      });
    } catch (err) {
      setMsg({ kind: "error", text: `Settings not saved. ${(err as Error).message}` });
    } finally {
      setSaving(false);
    }
  }

  const active = meta.strategies.find((x) => x.id === s.strategy)!;
  const activeParams = s.params[active.id] as Record<string, number | boolean>;
  const visibleFields = active.fields.filter(
    (f) => !f.visibleWhenAny || f.visibleWhenAny.some((k) => !!activeParams[k]),
  );
  const showAiProvider = !meta.hosted || (meta.hasAnthropicKey && meta.hasGeminiKey);
  const dirty = saved !== null && stableKey(s) !== stableKey(saved);
  const savedSetup = saved ? PRESETS.find((p) => presetMatches(p, saved)) : undefined;

  return (
    <form onSubmit={save} className="mx-auto w-full max-w-4xl px-3 py-6 sm:px-4">
      <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-1 max-w-[70ch] text-sm text-muted">
        Choose how signals are found and how much risk each one may carry.{" "}
        {meta.hosted ? "The next hourly scan uses saved changes" : "Saving restarts the engine with the new rules"}; past signals stay in History.
      </p>
      <p className="mt-2 max-w-[70ch] text-sm text-muted">
        {savedSetup ? (
          <>
            Saved setup: <span className="text-text">{savedSetup.name}</span>.{" "}
          </>
        ) : (
          <>Saved settings: your own, not one of the recommended setups. </>
        )}
        To switch to a tested setup in one click, open{" "}
        <Link href="/setups" className="text-text underline underline-offset-2 hover:text-entry">
          Setups
        </Link>
        .
      </p>

      {/* Strategy */}
      <Section title="Strategy" note="Only the selected strategy scans the market. Each keeps its own parameters.">
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Strategy">
          {meta.strategies.map((st) => {
            const on = st.id === s.strategy;
            return (
              <label key={st.id} className={`cursor-pointer rounded-md border p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-entry ${on ? "border-entry bg-raised" : "border-rule hover:border-rule-strong"}`}>
                <input type="radio" name="strategy" className="sr-only" checked={on} onChange={() => patch({ strategy: st.id })} />
                <span className="block font-medium">{st.name}</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">{st.summary}</span>
              </label>
            );
          })}
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {visibleFields.map((f) => {
            const v = activeParams[f.key];
            return f.type === "boolean" ? (
              <label key={f.key} className="flex flex-col gap-0.5 text-sm">
                <span className="flex items-center gap-2">
                  <input type="checkbox" checked={!!v} onChange={(e) => setParam(active.id, f.key, e.target.checked)} />
                  {f.label}
                </span>
                {f.help && <span className="pl-6 text-xs text-muted">{f.help}</span>}
              </label>
            ) : (
              <Field key={f.key} label={f.label} help={f.help}>
                <NumberInput value={Number(v)} min={f.min} max={f.max} step={f.step ?? 1} int={f.type === "int"} onChange={(n) => setParam(active.id, f.key, n)} />
              </Field>
            );
          })}
        </div>
      </Section>

      {/* Risk */}
      <Section title="Risk rules" note="Applied to every strategy. Stop = structure level ± buffer × ATR; targets are multiples of that risk.">
        <div className="grid gap-4 sm:grid-cols-3">
          {RISK_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} help={f.help}>
              <NumberInput
                value={s.risk[f.key]}
                min={f.min}
                max={f.max}
                step={f.step}
                onChange={(n) =>
                  patch({
                    risk: f.key === "rr1" ? { ...s.risk, rr1: n, minRR: n } : { ...s.risk, [f.key]: n },
                  })
                }
              />
            </Field>
          ))}
        </div>
      </Section>

      {/* Sessions */}
      <Section title="Trading sessions" note="A signal fires only if its bar closes inside an enabled session. Times follow each city's daylight saving.">
        <div className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(SESSION_LABEL) as SessionName[]).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={s.sessions.includes(k)}
                onChange={(e) => patch({ sessions: e.target.checked ? [...s.sessions, k] : s.sessions.filter((x) => x !== k) })}
              />
              {SESSION_LABEL[k]}
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={s.blockWeekend} onChange={(e) => patch({ blockWeekend: e.target.checked })} />
            No signals from Friday 21:00 to Sunday 21:00 UTC
          </label>
        </div>
      </Section>

      {/* Market */}
      <Section title="Market" note="Up to 8 pairs. More pairs and shorter timeframes use more Twelve Data credits.">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {meta.pairs.map((p) => {
            const on = s.pairs.includes(p);
            return (
              <label key={p} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && s.pairs.length >= 8}
                  onChange={(e) => patch({ pairs: e.target.checked ? [...s.pairs, p] : s.pairs.filter((x) => x !== p) })}
                />
                {p}
              </label>
            );
          })}
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Timeframe">
            <select className={input} value={s.timeframe} onChange={(e) => patch({ timeframe: e.target.value as Settings["timeframe"] })}>
              {TIMEFRAMES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
        </div>
      </Section>

      {/* Data */}
      <Section
        title="Price data"
        note={
          meta.hasTwelveDataKey
            ? "A Twelve Data key is set on the server."
            : meta.hosted
              ? "No Twelve Data key found. Add TWELVEDATA_API_KEY to the Vercel project's environment variables and redeploy to use live prices."
              : "No Twelve Data key found. Add TWELVEDATA_API_KEY to .env.local and restart the dev server to use live prices."
        }
      >
        <div className="grid gap-4 sm:grid-cols-3">
          {meta.hosted ? (
            <Field label="Source" help="Hosted mode always uses Twelve Data">
              <p className="rounded border border-rule bg-ink px-2 py-1.5 text-sm text-muted">Twelve Data</p>
            </Field>
          ) : (
            <Field label="Source">
              <select className={input} value={s.dataSource} onChange={(e) => patch({ dataSource: e.target.value as Settings["dataSource"] })}>
                <option value="auto">Twelve Data if a key is set, else demo</option>
                <option value="twelvedata">Twelve Data</option>
                <option value="demo">Demo (simulated prices)</option>
              </select>
            </Field>
          )}
          <Field label="Credits per minute" help="Free plan: 8">
            <NumberInput int min={1} value={s.creditsPerMinute} onChange={(n) => patch({ creditsPerMinute: n })} />
          </Field>
          <Field label="Credits per day" help="Free plan: 800">
            <NumberInput int min={10} value={s.creditsPerDay} onChange={(n) => patch({ creditsPerDay: n })} />
          </Field>
          {/* Only matters when the demo feed is (or may be) in use locally. */}
          {!meta.hosted && (s.dataSource === "demo" || (s.dataSource === "auto" && !meta.hasTwelveDataKey)) && (
            <Field label="Demo speed (seconds per bar)" help="How fast the demo feed draws a new bar">
              <NumberInput int min={2} max={120} value={s.demoBarSeconds} onChange={(n) => patch({ demoBarSeconds: n })} />
            </Field>
          )}
        </div>
      </Section>

      {/* AI */}
      <Section
        title="Explanations"
        note={`An AI model writes a short explanation for each new signal. It never sets or changes prices; if it's unavailable, a rule-based explanation is shown instead. Keys found on the server: ${
          [meta.hasAnthropicKey && "Anthropic", meta.hasGeminiKey && "Gemini"].filter(Boolean).join(", ") || "none"
        }.`}
      >
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.aiNotes} onChange={(e) => patch({ aiNotes: e.target.checked })} />
          Ask an AI model to explain new signals
        </label>
        {showAiProvider && (
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Field
                label="Provider"
                help={meta.hosted ? "Keys are Vercel environment variables; redeploy after adding one" : "Keys go in .env.local; restart the dev server after adding one"}
              >
                <select
                  className={input}
                  value={s.aiProvider}
                  disabled={!s.aiNotes}
                  onChange={(e) => patch({ aiProvider: e.target.value as Settings["aiProvider"] })}
                >
                  <option value="auto">Auto (Claude if its key is set, else Gemini)</option>
                  <option value="claude">Claude (Anthropic)</option>
                  <option value="gemini">Gemini (Google)</option>
                </select>
              </Field>
            </div>
          </div>
        )}
      </Section>

      <div className="sticky bottom-0 mt-6 flex flex-wrap items-center gap-4 border-t border-rule bg-ink py-3">
        <button type="submit" disabled={saving} className="min-h-10 rounded bg-entry px-4 font-medium text-ink hover:bg-entry/90 disabled:cursor-not-allowed disabled:opacity-50">
          {saving ? "Saving…" : meta.hosted ? "Save settings" : "Save and restart engine"}
        </button>
        {msg ? (
          <p
            role={msg.kind === "error" ? "alert" : "status"}
            className={`text-sm ${msg.kind === "error" ? "text-short" : "text-long"}`}
          >
            {msg.text}
          </p>
        ) : (
          dirty && <p className="text-sm text-entry">Unsaved changes</p>
        )}
      </div>
    </form>
  );
}

/** Order-independent fingerprint of settings, so reordered keys or lists don't count as changes. */
function stableKey(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stableKey).sort().join(",")}]`;
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${k}:${stableKey(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(x);
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <fieldset className="mt-6 rounded-md border border-rule bg-panel p-4">
      <legend className="px-1 font-semibold">{title}</legend>
      {note && <p className="-mt-1 mb-3 max-w-[75ch] text-xs text-muted">{note}</p>}
      {children}
    </fieldset>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span>{label}</span>
      {children}
      {help && <span className="text-xs text-muted">{help}</span>}
    </label>
  );
}

/** Readable name for a settings path from a server validation error, e.g. ["risk","rr2"] → "TP2 reward:risk". */
function fieldName(path: (string | number)[], meta: Meta): string {
  const [head, a, b] = path.map(String);
  if (head === "risk") return RISK_FIELDS.find((f) => f.key === a)?.label ?? a;
  if (head === "params") return meta.strategies.find((x) => x.id === a)?.fields.find((f) => f.key === b)?.label ?? `${a} ${b}`;
  const names: Record<string, string> = {
    creditsPerMinute: "Credits per minute",
    creditsPerDay: "Credits per day",
    demoBarSeconds: "Demo speed",
    pairs: "Market pairs",
    sessions: "Trading sessions",
  };
  return names[head] ?? head;
}

/**
 * Number field that keeps what the user types (even empty or half-typed) and only reports valid
 * numbers upward. Out-of-range or empty values are flagged next to the field, not replaced with 0.
 */
function NumberInput({
  value,
  min,
  max,
  step = 1,
  int = false,
  onChange,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  int?: boolean;
  onChange(n: number): void;
}) {
  const [text, setText] = useState(String(value));
  const [prev, setPrev] = useState(value);
  if (value !== prev) {
    // The value changed from outside (e.g. after saving): show it unless the field already says the same.
    setPrev(value);
    if (Number(text) !== value) setText(String(value));
  }
  const n = text.trim() === "" ? NaN : Number(text);
  const problem = Number.isNaN(n)
    ? "Enter a number."
    : int && !Number.isInteger(n)
      ? "Use a whole number."
      : min !== undefined && n < min
        ? `Use ${min} or more.`
        : max !== undefined && n > max
          ? `Use ${max} or less.`
          : null;
  const errId = useId();
  return (
    <>
      <input
        type="number"
        inputMode={int ? "numeric" : "decimal"}
        required
        className={`${input} ${problem ? "border-short" : ""}`}
        value={text}
        min={min}
        max={max}
        step={step}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? errId : undefined}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() !== "" && !Number.isNaN(v)) onChange(v);
        }}
      />
      {problem && (
        <span id={errId} className="text-xs text-short">
          {problem}
        </span>
      )}
    </>
  );
}
