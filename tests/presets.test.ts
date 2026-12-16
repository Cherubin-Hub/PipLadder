import { describe, expect, it } from "vitest";
import { applyPreset, PRESETS, presetById, presetMatches } from "@/lib/engine/presets";
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from "@/lib/engine/schema";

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
    const s = applyPreset(mine, presetById("swing")!);
    expect(s.pairs).toEqual(["EUR/JPY", "XAU/USD"]);
    expect(s.dataSource).toBe("demo");
    expect(s.creditsPerDay).toBe(50);
    expect(s.aiNotes).toBe(false);
    expect(s.aiProvider).toBe("gemini");
    expect(s.strategy).toBe("sr");
    expect(s.timeframe).toBe("4h");
  });

  it("resets the chosen strategy's parameters and turns the weekend block on", () => {
    const mine: Settings = {
      ...DEFAULT_SETTINGS,
      blockWeekend: false,
      params: { ...DEFAULT_SETTINGS.params, smc: { ...DEFAULT_SETTINGS.params.smc, swingStrength: 7 } },
    };
    const s = applyPreset(mine, presetById("balanced")!);
    expect(s.params.smc).toEqual(DEFAULT_SETTINGS.params.smc);
    expect(s.blockWeekend).toBe(true);
  });

  it("stops matching once a field is changed", () => {
    const p = presetById("balanced")!;
    const s = applyPreset(DEFAULT_SETTINGS, p);
    expect(presetMatches(p, { ...s, risk: { ...s.risk, atrBuffer: 1.1 } })).toBe(false);
    expect(presetMatches(p, { ...s, sessions: ["london"] })).toBe(false);
    expect(presetMatches(p, { ...s, timeframe: "4h" })).toBe(false);
    // Order of sessions does not matter.
    expect(presetMatches(p, { ...s, sessions: ["newyork", "london"] })).toBe(true);
  });

  it("the app's defaults are the Classic setup", () => {
    expect(PRESETS.filter((q) => presetMatches(q, DEFAULT_SETTINGS)).map((q) => q.id)).toEqual(["classic"]);
  });
});
