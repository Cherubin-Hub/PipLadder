"use client";

import { useEffect, useState } from "react";
import type { ParamField } from "@/lib/engine/strategies";
import type { SessionName, Settings, StrategyId } from "@/lib/engine/schema";
import { TIMEFRAMES } from "@/lib/engine/types";

interface Meta {
  strategies: { id: StrategyId; name: string; summary: string; fields: ParamField[] }[];
  pairs: string[];
  hasTwelveDataKey: boolean;
  hasAnthropicKey: boolean;
  hasGeminiKey: boolean;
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
  { key: "minRR", label: "Minimum reward:risk", help: "Signals below this are rejected", step: 0.1, min: 0.5, max: 10 },
  { key: "maxSpreadPctOfRisk", label: "Max spread (% of risk)", help: "Rejects stops too tight for the spread", step: 1, min: 1, max: 100 },
  { key: "expiryBars", label: "Expire after (bars)", help: "Open signals close at market after this", step: 1, min: 4, max: 500 },
];

const input = "w-full rounded border border-rule bg-ink px-2 py-1.5 text-sm price";

export function SettingsForm() {
  const [s, setS] = useState<Settings | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((j) => {
        setS(j.settings);
        setMeta(j.meta);
      })
      .catch((e) => setMsg({ kind: "error", text: `Could not load settings: ${e.message}` }));
  }, []);

  if (!s || !meta) return <p className="p-6 text-muted">{msg?.text ?? "Loading settings…"}</p>;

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
        const issue = j.issues?.[0];
        throw new Error(issue ? `${issue.path.join(".")}: ${issue.message}` : j.error);
      }
      setS(j.settings);
      setMsg({ kind: "ok", text: "Settings saved. The engine restarted and is reloading market data." });
    } catch (err) {
      setMsg({ kind: "error", text: `Settings not saved. ${(err as Error).message}` });
    } finally {
      setSaving(false);
    }
  }

  const active = meta.strategies.find((x) => x.id === s.strategy)!;

  return (
    <form onSubmit={save} className="mx-auto w-full max-w-4xl px-4 py-6">
      <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-1 max-w-[70ch] text-sm text-muted">
        Choose how signals are found and how much risk each one may carry. Saving restarts the engine with the new rules; past signals stay in History.
      </p>

      {/* Strategy */}
      <Section title="Strategy" note="Only the selected strategy scans the market. Each keeps its own parameters.">
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Strategy">
          {meta.strategies.map((st) => {
            const on = st.id === s.strategy;
            return (
              <label key={st.id} className={`cursor-pointer rounded-md border p-3 ${on ? "border-entry bg-raised" : "border-rule hover:border-rule-strong"}`}>
                <input type="radio" name="strategy" className="sr-only" checked={on} onChange={() => patch({ strategy: st.id })} />
                <span className="block font-medium">{st.name}</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">{st.summary}</span>
              </label>
            );
          })}
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {active.fields.map((f) => {
            const v = (s.params[active.id] as Record<string, number | boolean>)[f.key];
            return f.type === "boolean" ? (
              <label key={f.key} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={!!v} onChange={(e) => setParam(active.id, f.key, e.target.checked)} />
                {f.label}
              </label>
            ) : (
              <Field key={f.key} label={f.label} help={f.help}>
                <input
                  type="number"
                  className={input}
                  value={Number(v)}
                  min={f.min}
                  max={f.max}
                  step={f.step ?? 1}
                  onChange={(e) => setParam(active.id, f.key, f.type === "int" ? parseInt(e.target.value || "0", 10) : parseFloat(e.target.value || "0"))}
                />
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
              <input
                type="number"
                className={input}
                value={s.risk[f.key]}
                min={f.min}
                max={f.max}
                step={f.step}
                onChange={(e) => patch({ risk: { ...s.risk, [f.key]: Number(e.target.value) } })}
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
            : "No Twelve Data key found. Add TWELVEDATA_API_KEY to .env.local and restart the dev server to use live prices."
        }
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Source">
            <select className={input} value={s.dataSource} onChange={(e) => patch({ dataSource: e.target.value as Settings["dataSource"] })}>
              <option value="auto">Twelve Data if a key is set, else demo</option>
              <option value="twelvedata">Twelve Data</option>
              <option value="demo">Demo (simulated prices)</option>
            </select>
          </Field>
          <Field label="Credits per minute" help="Free plan: 8">
            <input type="number" className={input} min={1} value={s.creditsPerMinute} onChange={(e) => patch({ creditsPerMinute: Number(e.target.value) })} />
          </Field>
          <Field label="Credits per day" help="Free plan: 800">
            <input type="number" className={input} min={10} value={s.creditsPerDay} onChange={(e) => patch({ creditsPerDay: Number(e.target.value) })} />
          </Field>
          <Field label="Demo speed (seconds per bar)" help="Only used by the demo feed">
            <input type="number" className={input} min={2} max={120} value={s.demoBarSeconds} onChange={(e) => patch({ demoBarSeconds: Number(e.target.value) })} />
          </Field>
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
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Provider" help="Keys go in .env.local; restart the dev server after adding one">
            <select
              className={input}
              value={s.aiProvider}
              disabled={!s.aiNotes}
              onChange={(e) => patch({ aiProvider: e.target.value as Settings["aiProvider"] })}
            >
              <option value="auto">Auto: Claude if its key is set, else Gemini</option>
              <option value="claude">Claude (Anthropic)</option>
              <option value="gemini">Gemini (Google)</option>
            </select>
          </Field>
        </div>
      </Section>

      <div className="sticky bottom-0 mt-6 flex flex-wrap items-center gap-4 border-t border-rule bg-ink py-3">
        <button type="submit" disabled={saving} className="rounded bg-entry px-4 py-2 font-medium text-ink disabled:opacity-60">
          {saving ? "Saving…" : "Save and restart engine"}
        </button>
        {msg && (
          <p role={msg.kind === "error" ? "alert" : "status"} className={`text-sm ${msg.kind === "error" ? "text-short" : "text-long"}`}>
            {msg.text}
          </p>
        )}
      </div>
    </form>
  );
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
      {help && <span className="text-[11px] text-muted">{help}</span>}
    </label>
  );
}
