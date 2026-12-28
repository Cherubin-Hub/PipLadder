import { describe, expect, it } from "vitest";
import { applyPreset, PRESETS, presetById, presetMatches, STARTING_SETTINGS, type Preset } from "@/lib/engine/presets";
import { DEFAULT_SETTINGS, SettingsSchema, SignalSchema, type Settings } from "@/lib/engine/schema";

describe("recommended setups", () => {
  it("each preset gives valid settings that it matches", () => {
    for (const p of PRESETS) {
      const s = applyPreset(DEFAULT_SETTINGS, p);
      expect(SettingsSchema.safeParse(s).success, p.id).toBe(true);
      expect(presetMatches(p, s), p.id).toBe(true);
      expect(p.risk.rr2, p.id).toBeGreaterThanOrEqual(p.risk.rr1);
      // A minimum above TP1 would reject every signal.
      expect(p.risk.minRR, p.id).toBeLessThanOrEqual(p.risk.rr1);
      expect(p.sessions.length, p.id).toBeGreaterThan(0);
      // Changes must name real parameters of the strategy, or they would be silently dropped.
      for (const k of Object.keys(p.params ?? {})) expect(Object.keys(DEFAULT_SETTINGS.params[p.strategy]), `${p.id}.${k}`).toContain(k);
      // The server refuses a fast EMA that is not shorter than the slow one.
      expect(s.params["liquidity-sweep"].biasFast, p.id).toBeLessThan(s.params["liquidity-sweep"].biasSlow);
    }
  });

  it("has unique ids, and each applied preset matches only itself", () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    for (const p of PRESETS) {
      const s = applyPreset(DEFAULT_SETTINGS, p);
      expect(PRESETS.filter((q) => presetMatches(q, s)).map((q) => q.id)).toEqual([p.id]);
    }
  });

  it("keeps pairs, price data, credits and AI settings", () => {
    const mine: Settings = { ...DEFAULT_SETTINGS, pairs: ["EUR/JPY", "XAU/USD"], dataSource: "demo", creditsPerDay: 50, aiNotes: false, aiProvider: "gemini" };
    const s = applyPreset(mine, presetById("intraday-sweep")!);
    expect(s.pairs).toEqual(["EUR/JPY", "XAU/USD"]);
    expect(s.dataSource).toBe("demo");
    expect(s.creditsPerDay).toBe(50);
    expect(s.aiNotes).toBe(false);
    expect(s.aiProvider).toBe("gemini");
    expect(s.strategy).toBe("liquidity-sweep");
    expect(s.timeframe).toBe("1h");
  });

  it("resets the chosen strategy's parameters and turns the weekend block on", () => {
    const mine: Settings = {
      ...DEFAULT_SETTINGS,
      blockWeekend: false,
      params: { "liquidity-sweep": { ...DEFAULT_SETTINGS.params["liquidity-sweep"], swingStrength: 7 } },
    };
    const s = applyPreset(mine, presetById("intraday-sweep")!);
    expect(s.params["liquidity-sweep"].swingStrength).toBe(DEFAULT_SETTINGS.params["liquidity-sweep"].swingStrength);
    expect(s.blockWeekend).toBe(true);
  });

  it("stops matching once a field is changed", () => {
    const p = presetById("intraday-sweep")!;
    const s = applyPreset(DEFAULT_SETTINGS, p);
    expect(presetMatches(p, { ...s, risk: { ...s.risk, atrBuffer: 0.2 } })).toBe(false);
    expect(presetMatches(p, { ...s, sessions: ["london"] })).toBe(false);
    expect(presetMatches(p, { ...s, timeframe: "4h" })).toBe(false);
    // Order of sessions does not matter.
    expect(presetMatches(p, { ...s, sessions: ["newyork", "london"] })).toBe(true);
  });

  it("applies a preset's own parameters and weekend rule, keeping the user's pairs", () => {
    const p: Preset = {
      ...presetById("intraday-sweep")!,
      id: "test",
      params: { swingStrength: 4 },
      blockWeekend: false,
    };
    const mine: Settings = { ...DEFAULT_SETTINGS, pairs: ["EUR/USD", "GBP/USD"] };
    const s = applyPreset(mine, p);
    expect(s.pairs).toEqual(["EUR/USD", "GBP/USD"]);
    expect(s.params["liquidity-sweep"].swingStrength).toBe(4);
    expect(s.params["liquidity-sweep"].breakBars).toBe(DEFAULT_SETTINGS.params["liquidity-sweep"].breakBars);
    expect(s.blockWeekend).toBe(false);
    expect(presetMatches(p, s)).toBe(true);
    expect(presetMatches(p, { ...s, pairs: ["USD/JPY"] })).toBe(true);
    expect(presetMatches(p, { ...s, blockWeekend: true })).toBe(false);
    expect(presetMatches(p, { ...s, params: { "liquidity-sweep": { ...s.params["liquidity-sweep"], swingStrength: 3 } } })).toBe(false);
  });

  it("new installs start with the 1h Liquidity sweep", () => {
    expect(PRESETS.filter((q) => presetMatches(q, STARTING_SETTINGS)).map((q) => q.id)).toEqual(["intraday-sweep"]);
  });

  it("keeps the rest of the settings saved with a removed strategy, and still loads its signals", () => {
    const old = { ...DEFAULT_SETTINGS, strategy: "smc", pairs: ["EUR/JPY"], params: { smc: { swingStrength: 3 } }, dayplan: { useBias: true } };
    const s = SettingsSchema.parse(old);
    expect(s.strategy).toBe("liquidity-sweep");
    expect(s.pairs).toEqual(["EUR/JPY"]);
    expect(s.params["liquidity-sweep"]).toEqual(DEFAULT_SETTINGS.params["liquidity-sweep"]);
    for (const id of ["ema-rsi", "sr", "smc", "liquidity-sweep"]) expect(SignalSchema.shape.strategy.safeParse(id).success, id).toBe(true);
  });
});
