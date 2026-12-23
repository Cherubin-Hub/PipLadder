import { SettingsSchema } from "@/lib/engine/schema";
import { SUPPORTED_PAIRS } from "@/lib/engine/pips";
import { STRATEGIES } from "@/lib/engine/strategies";
import { getSettings, isHosted, saveSettings } from "@/lib/server/db";
import { engine } from "@/lib/server/engine";
import { keyStatus } from "@/lib/ai/explain";

export const dynamic = "force-dynamic";

function meta() {
  return {
    strategies: Object.values(STRATEGIES).map((s) => ({ id: s.id, name: s.name, summary: s.summary, fields: s.fields })),
    pairs: SUPPORTED_PAIRS,
    hasTwelveDataKey: !!process.env.TWELVEDATA_API_KEY?.trim(),
    hasAnthropicKey: keyStatus().anthropic,
    hasGeminiKey: keyStatus().gemini,
    hosted: isHosted(),
  };
}

export async function GET() {
  if (isHosted()) return Response.json({ settings: await getSettings(), meta: meta() });
  const eng = engine();
  await eng.ensureStarted();
  return Response.json({ settings: eng.settings, meta: meta() });
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = SettingsSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid settings", issues: parsed.error.issues }, { status: 400 });
  }
  const s = parsed.data;
  if (s.params["ema-rsi"].fast >= s.params["ema-rsi"].slow) {
    return Response.json({ error: "Fast EMA must be shorter than slow EMA" }, { status: 400 });
  }
  const ls = s.params["liquidity-sweep"];
  if (ls.useTrendFilter && ls.biasFast >= ls.biasSlow) {
    return Response.json({ error: "Trend fast EMA must be shorter than slow EMA" }, { status: 400 });
  }
  if (!(ls.usePd || ls.usePw || ls.useAsia || ls.useSessions || ls.useEq || ls.useSwing)) {
    return Response.json({ error: "Enable at least one liquidity pool" }, { status: 400 });
  }
  if (s.risk.rr2 < s.risk.rr1) {
    return Response.json({ error: "TP2 R:R must be ≥ TP1 R:R" }, { status: 400 });
  }
  if (s.sessions.length === 0) {
    return Response.json({ error: "Enable at least one session" }, { status: 400 });
  }
  if (isHosted()) {
    // No engine to restart: the next hourly scan picks the new settings up.
    await saveSettings({ ...s, dataSource: "twelvedata" });
    return Response.json({ settings: s, meta: meta() });
  }
  await engine().restart(s);
  return Response.json({ settings: s, meta: meta() });
}
