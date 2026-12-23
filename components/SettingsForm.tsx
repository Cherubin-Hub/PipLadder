"use client";

import { InfoTip } from "./InfoTip";
import { SettingsSkeleton } from "./LoadingSkeletons";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { applyPreset, PRESETS, presetMatches } from "@/lib/engine/presets";
import type { ParamField } from "@/lib/engine/strategies";
import type { SessionName, Settings, StrategyId } from "@/lib/engine/schema";
import { TIMEFRAMES } from "@/lib/engine/types";
import { ui } from "@/lib/client/ui";

interface Meta {
  strategies: { id: StrategyId; name: string; summary: string; fields: ParamField[] }[];
  pairs: string[];
  hasTwelveDataKey: boolean;
  hasAnthropicKey: boolean;
  hasGeminiKey: boolean;
  hosted?: boolean;
}

interface TipCopy {
  text: string;
  effect?: string;
}

const SESSION_LABEL: Record<SessionName, string> = {
  asia: "Asia (Tokyo 09:00–18:00)",
  london: "London (07:00–16:00 London time)",
  newyork: "New York (08:00–17:00 New York time)",
  overlap: "London/New York overlap only",
};

const SESSION_TIP: Record<SessionName, TipCopy> = {
  asia: {
    text: "Allows signals when a candle closes during Tokyo business hours (09:00–18:00 JST). Moves are often calmer, with JPY pairs and gold most active.",
    effect: "On: more signals around the clock (used by 4-hour and daily setups). Off: skips Asia hours.",
  },
  london: {
    text: "Allows signals when a candle closes during London hours (07:00–16:00 Europe/London, DST-aware). Usually the busiest stretch for EUR and GBP pairs.",
    effect: "On: catches European session moves and breakouts. Off: skips London-only hours.",
  },
  newyork: {
    text: "Allows signals when a candle closes during New York hours (08:00–17:00 America/New_York, DST-aware). High liquidity and major US news releases.",
    effect: "On: catches US session moves. Off: skips New York-only hours.",
  },
  overlap: {
    text: "Matches only the hours when both London and New York are open at the same time (typically about 3 hours a day), when spreads are tightest.",
    effect: "Use this on its own for fewer, peak-hour signals. If London or New York is also checked, this adds nothing extra.",
  },
};

const WEEKEND_TIP: TipCopy = {
  text: "Blocks new signals between Friday 21:00 UTC and Sunday 21:00 UTC, when forex markets are closed or just reopening with thin liquidity and wide spreads.",
  effect: "Recommended on for intraday and 4-hour charts. Turn off for daily candles that close at midnight UTC.",
};

const STRATEGY_PARAM_TIP: Partial<Record<StrategyId, Record<string, TipCopy>>> = {
  "liquidity-sweep": {
    usePd: {
      text: "Watches the prior forex day's highest and lowest prices (measured to 17:00 New York time). Traders often park stops just beyond these levels.",
      effect: "On: detects when price pokes past yesterday's high or low and closes back inside. Each level fires at most once per day.",
    },
    usePw: {
      text: "Watches the previous full trading week's highest and lowest prices. These are major levels, so they trigger much less often than daily highs and lows.",
      effect: "On: adds weekly sweep signals (highest priority if daily and weekly trigger together).",
    },
    useAsia: {
      text: "Watches the high and low formed between 00:00 UTC and the London open (07:00 London time). Often swept when European volume arrives.",
      effect: "Applies only to intraday charts (1h or faster); ignored on 4h and daily charts.",
    },
    useSessions: {
      text: "Watches the high and low of the last finished London session (07:00–16:00 London time) and New York session (08:00–17:00 New York time).",
      effect: "Applies only to intraday charts (1h or faster); ignored on 4h and daily charts.",
    },
    useConfirm15m: {
      text: "When price returns to the 50% level, waits for a 15-minute candle that touches the level and closes back in the trade's direction, then enters at that candle's close. The stop stays put and both targets are measured again from the real entry.",
      effect: "On: skips pullbacks that run straight through the level, but the entry is a little worse. Works on 30min and 1h charts, and uses 1 extra credit every 15 minutes for each pair with a waiting signal.",
    },
    useEq: {
      text: "Watches equal highs (double tops) and equal lows (double bottoms), where stop-losses often cluster tightly together.",
      effect: "On: reveals equal-level tolerance and swing settings below.",
    },
    useSwing: {
      text: "Watches confirmed fractal swing highs and lows on the current chart that price has not touched yet.",
      effect: "On: produces more signals, though individual swings are weaker than daily levels. Reveals swing settings below.",
    },
    reclaimBars: {
      text: "How many closed candles price has to move back inside the swept level after piercing it.",
      effect: "1: must wick past and close back inside on the same candle (strictest, cleanest rejection). 2–3: allows brief closes outside before snapping back (more signals).",
    },
    maxBreachAtr: {
      text: "Maximum distance price may poke beyond the level, measured in multiples of ATR (recent average candle size).",
      effect: "Lower (e.g. 0.5): only shallow fakeouts qualify. Higher (e.g. 1.5–2): allows deeper spikes. Moves past this limit count as breakouts, not sweeps.",
    },
    swingStrength: {
      text: "Number of bars on each side that must be lower (for a swing high) or higher (for a swing low) to confirm a pivot.",
      effect: "Lower: spots smaller, more frequent pivots faster. Higher: keeps only major turning points, with more lag.",
    },
    swingLookback: {
      text: "How many past candles are scanned for untouched swing highs/lows and equal highs/lows.",
      effect: "Higher: keeps older levels in play. Lower: focuses only on recent price action.",
    },
    eqTolAtr: {
      text: "How close two swing highs or lows must be (as a fraction of ATR) to count as 'equal' rather than separate levels.",
      effect: "Lower (e.g. 0.1): very tight double tops/bottoms, fewer matches. Higher (e.g. 0.3): looser matching, more equal-level zones.",
    },
    useTrendFilter: {
      text: "Filters signals using two exponential moving averages (EMAs) on aggregated higher-timeframe candles (daily for 4h, 4h for 1h, 1h for 15min). Uses no extra API credits.",
      effect: "On: buys only when the higher-timeframe trend is up and sells only when it is down. Off: takes sweeps in both directions.",
    },
    biasFast: {
      text: "Shorter EMA period on the higher-timeframe chart used to read trend direction. A trend counts as up when price and this EMA are both above the slow EMA.",
      effect: "Lower: reacts faster to trend shifts (more flips). Higher: smoother trend reading, slower to turn. Must stay below Trend slow EMA.",
    },
    biasSlow: {
      text: "Longer EMA period on the higher-timeframe chart that acts as the baseline for trend direction.",
      effect: "Higher: tracks broader, longer-lasting trends. Lower: tracks shorter swings. Must stay above Trend fast EMA (max 60 so it fits inside stored history).",
    },
    useStructureBreak: {
      text: "After a sweep, waits for proof that price has turned: a candle must close beyond the nearest swing on the other side (below the last swing low for a sell, above the last swing high for a buy). The sweep is dropped if price first goes past its extreme.",
      effect: "On: far fewer signals, each with a confirmed turn. Off: signals as soon as price closes back inside the level.",
    },
    breakBars: {
      text: "How many closed candles after the sweep the structure break may take. If it has not happened by then, the sweep is ignored.",
      effect: "Lower (e.g. 6): only quick reversals. Higher (e.g. 24): also accepts slow ones, with more signals.",
    },
    breakSwing: {
      text: "How many candles on each side confirm the swing that has to break.",
      effect: "Lower: smaller, closer swings that break sooner. Higher: bigger swings, so later and fewer signals.",
    },
    minDisplacementAtr: {
      text: "The move away from the sweep needs at least one candle with a body this large, measured in multiples of ATR (recent average candle size).",
      effect: "Higher: only strong, decisive moves count. 0: turns this check off.",
    },
    useFibLimit: {
      text: "Posts a pending limit order at a 50% pullback instead of entering at the close. With the structure break on, 50% is measured across the whole move, from the sweep's extreme to the end of the move. With it off, it is the middle of the last closed candle.",
      effect: "On: tighter entry and stop distance, but misses strong reversals that run without pulling back. Off: enters immediately at the closed candle's close.",
    },
    limitExpiryBars: {
      text: "How many closed candles an unfilled 50% Fib limit order waits before cancelling (it also cancels early if TP1 hits first). Once filled, the trade runs to SL, TP2, or Expire after (bars).",
      effect: "Lower (e.g. 3): requires an immediate pullback. Higher (e.g. 12): gives price more time to retrace (slightly higher fill rate).",
    },
  },
  smc: {
    swingStrength: {
      text: "Bars required on each side of a candle to confirm a swing high or low used for breaks of structure.",
      effect: "Lower: detects more frequent, minor structure breaks. Higher: requires major swings.",
    },
    bosWindow: {
      text: "How far back (in closed bars) a break of structure may be and still produce a return-to-zone signal.",
      effect: "Higher: keeps older order blocks and gaps active longer. Lower: requires fresher breaks.",
    },
    obSearch: {
      text: "How many bars before a break of structure to look back for the last opposite-colored candle (the order block).",
      effect: "Higher: catches longer impulsive legs. Lower: sticks tightly to the candles just before the break.",
    },
    preferFvg: {
      text: "When both a fair value gap (3-candle imbalance) and an order block are fresh, chooses which zone takes priority.",
      effect: "On: checks the fair value gap first. Off: checks the order block first.",
    },
  },
  sr: {
    swingStrength: {
      text: "Bars required on each side of a candle to confirm a swing high or low used to build support and resistance zones.",
      effect: "Lower: more zones from smaller swings. Higher: fewer, stronger zones.",
    },
    zoneLookback: {
      text: "How many recent candles are scanned to build support and resistance zones.",
      effect: "Higher: includes older historical levels. Lower: focuses on recent structure.",
    },
    mergeAtr: {
      text: "Distance (as a fraction of ATR) within which nearby swing prices merge into a single zone.",
      effect: "Lower: narrower, stricter zones. Higher: wider zones that group more touches together.",
    },
    retestWindow: {
      text: "Maximum bars after a breakout candle that price may return to retest the zone and still trigger a breakout-and-retest signal.",
      effect: "Higher: accepts later pullbacks. Lower: demands an immediate retest.",
    },
    minWickPct: {
      text: "Minimum rejection wick size as a fraction of the candle's full high-to-low range (e.g. 0.5 = at least half the candle is wick).",
      effect: "Higher: only sharp pin-bar rejections qualify. Lower: allows milder rejections.",
    },
  },
  "ema-rsi": {
    fast: {
      text: "Period of the faster exponential moving average (EMA). A BUY fires when this crosses above the slow EMA.",
      effect: "Lower: earlier crossovers and more signals, with more whipsaws. Must stay below Slow EMA.",
    },
    slow: {
      text: "Period of the slower exponential moving average (EMA) that defines the baseline trend.",
      effect: "Higher: slower, smoother signals focused on larger trends. Must stay above Fast EMA.",
    },
    rsiPeriod: {
      text: "Number of bars used to calculate the Relative Strength Index (RSI), which measures recent momentum from 0 to 100.",
      effect: "Lower: more sensitive momentum readings. Higher: smoother, slower readings.",
    },
    rsiMid: {
      text: "RSI threshold that confirms direction: buys need RSI above this value, sells need RSI below it.",
      effect: "50 is neutral. Raising it demands stronger bullish momentum (and looser bearish filter); usually best left near 50.",
    },
    lookback: {
      text: "Number of recent candles checked to find the swing low (BUY) or swing high (SELL) that anchors the stop loss.",
      effect: "Higher: places stops further back (wider risk). Lower: tighter stops closer to entry.",
    },
  },
};

const RISK_FIELDS: {
  key: keyof Settings["risk"];
  label: string;
  tip: TipCopy;
  step: number;
  min: number;
  max: number;
}[] = [
  {
    key: "atrPeriod",
    label: "ATR period",
    tip: {
      text: "Number of closed candles used to compute ATR (Average True Range), which measures how much price typically moves per bar.",
      effect: "Lower (e.g. 7–10): adapts quickly to sudden volatility spikes. Higher (e.g. 20+): smoother, steadier stop buffers. 14 is standard.",
    },
    step: 1,
    min: 5,
    max: 50,
  },
  {
    key: "atrBuffer",
    label: "Stop buffer (×ATR)",
    tip: {
      text: "Extra breathing room added past the setup's structure level when placing the stop loss: SL = structure ± buffer × ATR.",
      effect: "Lower (e.g. 0.5): tighter stops and bigger reward potential, but easier to get clipped by noise. Higher (e.g. 1.5): wider stops with more room to breathe.",
    },
    step: 0.1,
    min: 0,
    max: 5,
  },
  {
    key: "rr1",
    label: "TP1 reward:risk",
    tip: {
      text: "First profit target as a multiple of the risk distance (entry to stop loss). Also acts as the minimum allowed reward:risk. Once TP1 hits, half the position closes and the stop for the other half moves to entry (breakeven).",
      effect: "Lower (e.g. 1.5): hit more often, smaller wins. Higher (e.g. 2.0+): hit less often, bigger wins.",
    },
    step: 0.1,
    min: 0.5,
    max: 10,
  },
  {
    key: "rr2",
    label: "TP2 reward:risk",
    tip: {
      text: "Profit target for the half still open after TP1, as a multiple of the initial risk distance. Must be equal to or greater than TP1.",
      effect: "Higher (e.g. 3–4): bigger winners on strong moves, but the second half stops back at breakeven more often.",
    },
    step: 0.1,
    min: 0.5,
    max: 20,
  },
  {
    key: "maxSpreadPctOfRisk",
    label: "Max spread (% of risk)",
    tip: {
      text: "Guards against trading costs eating the setup. Rejects a signal when the pair's typical spread exceeds this percentage of the entry-to-stop distance.",
      effect: "Lower (e.g. 5–10%): stricter cost protection (blocks very tight stops). Higher: allows tighter stops even when spread takes a bigger bite.",
    },
    step: 1,
    min: 1,
    max: 100,
  },
  {
    key: "expiryBars",
    label: "Expire after (bars)",
    tip: {
      text: "Maximum number of candles a trade stays open. If neither stop loss nor TP2 is hit by then, whatever is still open closes at the latest bar close.",
      effect: "For example, 48 bars is 2 days on 1h or 8 days on 4h. Lower: frees up signals sooner. Higher: gives trades more time to play out.",
    },
    step: 1,
    min: 4,
    max: 500,
  },
];

const MARKET_TIP: Record<"pairs" | "timeframe", TipCopy> = {
  pairs: {
    text: "Currency pairs and gold (XAU/USD) the scanner watches. You can enable up to 8 at once.",
    effect: "Each pair uses about 1 Twelve Data credit per scan. More pairs mean more signals and higher credit usage.",
  },
  timeframe: {
    text: "Candle size the strategy runs on. Strategies always wait for a candle to close before firing, so signals never repaint.",
    effect: "Shorter (15min–1h): faster, more frequent, noisier signals. Longer (4h–1day): fewer, steadier signals. Setups are tested for a specific timeframe.",
  },
};

const DATA_TIP: Record<"dataSource" | "creditsPerMinute" | "creditsPerDay" | "demoBarSeconds", TipCopy> = {
  dataSource: {
    text: "Where price candles come from. Twelve Data supplies real market quotes; Demo generates simulated prices for testing without an API key.",
    effect: "Auto uses Twelve Data whenever TWELVEDATA_API_KEY is set on the server, and falls back to Demo otherwise. Hosted mode always uses Twelve Data.",
  },
  creditsPerMinute: {
    text: "Self-imposed cap on Twelve Data API requests sent in any 60-second window.",
    effect: "Keep at 8 on the free plan so requests stay inside rate limits. Raise only if you upgrade your Twelve Data plan.",
  },
  creditsPerDay: {
    text: "Self-imposed daily budget of Twelve Data API requests.",
    effect: "Keep at 800 on the free plan. Each hourly scan uses about 1 credit per selected pair (up to 192/day with 8 pairs). A pair waiting for a 15-minute confirmation adds up to 4 an hour.",
  },
  demoBarSeconds: {
    text: "How many real seconds pass before the local Demo feed closes one simulated candle and starts the next.",
    effect: "Lower (e.g. 2–4s): faster simulation for testing. Higher: slower, calmer demo replay.",
  },
};

const AI_TIP: Record<"aiNotes" | "aiProvider", TipCopy> = {
  aiNotes: {
    text: "When enabled, an AI model writes a 1–3 sentence plain-English summary of each finished signal. It can never invent or change Entry, Stop Loss, or Take Profit prices.",
    effect: "On: richer signal notes (falls back to a rule-based summary if slow or offline). Off: always uses the instant rule-based summary.",
  },
  aiProvider: {
    text: "Chooses which AI model writes signal explanations when more than one provider key is configured.",
    effect: "Auto picks Claude if ANTHROPIC_API_KEY is set, otherwise Gemini.",
  },
};

const input = `${ui.field} price`;

export function SettingsForm() {
  const [s, setS] = useState<Settings | null>(null);
  /** What the server has: compared with the form to show unsaved changes. */
  const [saved, setSaved] = useState<Settings | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [saving, setSaving] = useState(false);
  const [restoreCount, setRestoreCount] = useState(0);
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
      <div className={`${ui.page} max-w-4xl`}>
        <h1 className={ui.title}>Settings</h1>
        {loadError ? (
          <div role="alert" className={`${ui.alert} mt-4 max-w-md`}>
            <p className="text-sm text-body">Settings could not be loaded. {loadError}</p>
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
  const paramTip = (f: ParamField): TipCopy =>
    STRATEGY_PARAM_TIP[active.id]?.[f.key] ?? { text: f.help ?? "Adjusts how this strategy looks for setups." };
  const showAiProvider = !meta.hosted || (meta.hasAnthropicKey && meta.hasGeminiKey);
  const dirty = saved !== null && stableKey(s) !== stableKey(saved);
  const savedSetup = saved ? PRESETS.find((p) => presetMatches(p, saved)) : undefined;
  const targetPreset =
    savedSetup ??
    PRESETS.find((p) => !p.comingSoon && p.strategy === s.strategy) ??
    PRESETS.find((p) => p.id === "classic" && p.strategy === s.strategy && p.timeframe === s.timeframe) ??
    PRESETS.find((p) => p.strategy === s.strategy && p.timeframe === s.timeframe) ??
    PRESETS.find((p) => p.strategy === s.strategy);
  const isAtDefault = targetPreset ? presetMatches(targetPreset, s) : true;
  const saveLabel = meta.hosted ? "Save settings" : "Save and restart engine";

  function restoreDefaults() {
    if (!targetPreset || !s) return;
    const next = applyPreset(s, targetPreset);
    setS(next);
    setRestoreCount((n) => n + 1);
    const alreadySaved = saved !== null && stableKey(next) === stableKey(saved);
    setMsg({
      kind: "ok",
      text: alreadySaved
        ? `Restored ${targetPreset.name} defaults.`
        : `Restored ${targetPreset.name} defaults. Click ${saveLabel} to apply.`,
    });
  }

  return (
    <form onSubmit={save} className={`${ui.page} max-w-4xl`}>
      <h1 className={ui.title}>Settings</h1>
      <p className={ui.intro}>
        Fine-tune the active setup and how much risk each signal may carry.{" "}
        {meta.hosted ? "The next hourly scan uses saved changes" : "Saving restarts the engine with the new rules"}; past signals stay in History.
      </p>
      <p className="mt-2 max-w-[72ch] text-sm leading-relaxed text-muted">
        {savedSetup ? (
          <>
            Saved setup: <span className="font-bold text-text">{savedSetup.name}</span>.{" "}
          </>
        ) : (
          <>Saved settings: your own, not one of the recommended setups. </>
        )}
        To switch strategies or setups, open{" "}
        <Link href="/setups" className={ui.link}>
          Setups
        </Link>
        . Hover or tap <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-rule-strong bg-raised align-text-bottom text-[11px] font-semibold text-body">?</span> next to any option to learn what it does.
      </p>

      {/* Active strategy parameters (chosen on /setups) */}
      <Section title={`Strategy: ${active.name}`} note={active.summary}>
        <div className="grid gap-4 sm:grid-cols-3">
          {visibleFields.map((f) => {
            const v = activeParams[f.key];
            const tip = paramTip(f);
            return f.type === "boolean" ? (
              <CheckOption
                key={f.key}
                label={f.label}
                checked={!!v}
                tip={tip}
                onChange={(checked) => setParam(active.id, f.key, checked)}
              />
            ) : (
              <Field key={f.key} label={f.label} tip={tip}>
                {(id) => (
                  <NumberInput
                    key={`${active.id}-${f.key}-${restoreCount}`}
                    id={id}
                    value={Number(v)}
                    min={f.min}
                    max={f.max}
                    step={f.step ?? 1}
                    int={f.type === "int"}
                    onChange={(n) => setParam(active.id, f.key, n)}
                  />
                )}
              </Field>
            );
          })}
        </div>
      </Section>

      {/* Risk */}
      <Section title="Risk rules" note="Applied to every strategy. Stop = structure level ± buffer × ATR; targets are multiples of that risk.">
        <div className="grid gap-4 sm:grid-cols-3">
          {RISK_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} tip={f.tip}>
              {(id) => (
                <NumberInput
                  key={`risk-${f.key}-${restoreCount}`}
                  id={id}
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
              )}
            </Field>
          ))}
        </div>
      </Section>

      {/* Sessions */}
      <Section title="Trading sessions" note="A signal fires only if its bar closes inside an enabled session. Times follow each city's daylight saving.">
        <div className="grid gap-3 sm:grid-cols-2">
          {(Object.keys(SESSION_LABEL) as SessionName[]).map((k) => (
            <CheckOption
              key={k}
              label={SESSION_LABEL[k]}
              checked={s.sessions.includes(k)}
              tip={SESSION_TIP[k]}
              onChange={(checked) => patch({ sessions: checked ? [...s.sessions, k] : s.sessions.filter((x) => x !== k) })}
            />
          ))}
          <CheckOption
            label="No signals from Friday 21:00 to Sunday 21:00 UTC"
            checked={s.blockWeekend}
            tip={WEEKEND_TIP}
            onChange={(checked) => patch({ blockWeekend: checked })}
          />
        </div>
      </Section>

      {/* Market */}
      <Section title="Market" note="Choose up to 8 instruments and the candle size to scan.">
        <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-body">
          <span>Pairs <span className="price font-normal text-muted">({s.pairs.length}/8)</span></span>
          <InfoTip label="Pairs" {...MARKET_TIP.pairs} />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {meta.pairs.map((p) => {
            const on = s.pairs.includes(p);
            return (
              <label
                key={p}
                className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 text-sm font-semibold has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 ${on ? "border-entry/60 bg-raised text-text" : "border-transparent bg-raised text-body hover:border-rule-strong"}`}
              >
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
          <Field label="Timeframe" tip={MARKET_TIP.timeframe}>
            {(id) => (
              <select id={id} className={input} value={s.timeframe} onChange={(e) => patch({ timeframe: e.target.value as Settings["timeframe"] })}>
                {TIMEFRAMES.map((t) => <option key={t}>{t}</option>)}
              </select>
            )}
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
            <Field label="Source" tip={DATA_TIP.dataSource}>
              {() => <p className="flex min-h-10 items-center rounded-md border border-rule bg-raised px-3 text-sm text-muted">Twelve Data</p>}
            </Field>
          ) : (
            <Field label="Source" tip={DATA_TIP.dataSource}>
              {(id) => (
                <select id={id} className={input} value={s.dataSource} onChange={(e) => patch({ dataSource: e.target.value as Settings["dataSource"] })}>
                  <option value="auto">Twelve Data if a key is set, else demo</option>
                  <option value="twelvedata">Twelve Data</option>
                  <option value="demo">Demo (simulated prices)</option>
                </select>
              )}
            </Field>
          )}
          <Field label="Credits per minute" tip={DATA_TIP.creditsPerMinute}>
            {(id) => <NumberInput id={id} int min={1} value={s.creditsPerMinute} onChange={(n) => patch({ creditsPerMinute: n })} />}
          </Field>
          <Field label="Credits per day" tip={DATA_TIP.creditsPerDay}>
            {(id) => <NumberInput id={id} int min={10} value={s.creditsPerDay} onChange={(n) => patch({ creditsPerDay: n })} />}
          </Field>
          {/* Only matters when the demo feed is (or may be) in use locally. */}
          {!meta.hosted && (s.dataSource === "demo" || (s.dataSource === "auto" && !meta.hasTwelveDataKey)) && (
            <Field label="Demo speed (seconds per bar)" tip={DATA_TIP.demoBarSeconds}>
              {(id) => <NumberInput id={id} int min={2} max={120} value={s.demoBarSeconds} onChange={(n) => patch({ demoBarSeconds: n })} />}
            </Field>
          )}
        </div>
      </Section>

      {/* AI */}
      <Section
        title="Explanations"
        note={`Plain-English notes attached to each new signal. Keys found on the server: ${
          [meta.hasAnthropicKey && "Anthropic", meta.hasGeminiKey && "Gemini"].filter(Boolean).join(", ") || "none"
        }.`}
      >
        <CheckOption
          label="Ask an AI model to explain new signals"
          checked={s.aiNotes}
          tip={AI_TIP.aiNotes}
          onChange={(checked) => patch({ aiNotes: checked })}
        />
        {showAiProvider && (
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Field label="Provider" tip={AI_TIP.aiProvider}>
                {(id) => (
                  <select
                    id={id}
                    className={input}
                    value={s.aiProvider}
                    disabled={!s.aiNotes}
                    onChange={(e) => patch({ aiProvider: e.target.value as Settings["aiProvider"] })}
                  >
                    <option value="auto">Auto (Claude if its key is set, else Gemini)</option>
                    <option value="claude">Claude (Anthropic)</option>
                    <option value="gemini">Gemini (Google)</option>
                  </select>
                )}
              </Field>
            </div>
          </div>
        )}
      </Section>

      <div className={ui.actionBar}>
        <button type="submit" disabled={saving} className={ui.btnPrimary}>
          {saving ? "Saving…" : saveLabel}
        </button>
        {targetPreset && (
          <button
            type="button"
            disabled={saving || isAtDefault}
            onClick={restoreDefaults}
            aria-label={`Restore default settings for ${targetPreset.name}`}
            className={ui.btnSecondary}
          >
            Restore defaults
          </button>
        )}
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
    <fieldset className={`${ui.card} mt-5`}>
      {/* A floated legend sits inside the card instead of on its border. */}
      <legend className={`${ui.cardTitle} float-left w-full`}>{title}</legend>
      <div className="clear-both">
        {note && <p className={`${ui.cardNote} mb-4`}>{note}</p>}
        {!note && <div className="mb-4" />}
        {children}
      </div>
    </fieldset>
  );
}

/** Input label with an accessible hover/focus/tap tooltip placed outside the <label> tag. */
function Field({ label, tip, children }: { label: string; tip: TipCopy; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <div className="flex items-center gap-1.5">
        <label htmlFor={id} className="font-semibold leading-snug text-body">
          {label}
        </label>
        <InfoTip label={label} {...tip} />
      </div>
      {children(id)}
    </div>
  );
}

/** Checkbox option with the tooltip button kept outside the <label> so tapping ? never toggles the box. */
function CheckOption({
  label,
  checked,
  tip,
  onChange,
}: {
  label: string;
  checked: boolean;
  tip: TipCopy;
  onChange(checked: boolean): void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5 rounded-lg bg-raised px-3 py-2.5 text-sm">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 shrink-0" />
      <label htmlFor={id} className="flex-1 cursor-pointer leading-snug text-body">
        {label}
      </label>
      <InfoTip label={label} {...tip} />
    </div>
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
  id,
  value,
  min,
  max,
  step = 1,
  int = false,
  onChange,
}: {
  id?: string;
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
        id={id}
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
