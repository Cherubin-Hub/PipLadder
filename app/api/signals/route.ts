import { computeStats } from "@/lib/engine/tracker";
import { clearSignals, isHosted, listSignals } from "@/lib/server/db";
import { engine } from "@/lib/server/engine";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const opt = (k: string) => u.searchParams.get(k) || undefined;
  const signals = await listSignals({
    pair: opt("pair"),
    strategy: opt("strategy"),
    status: opt("status"),
    feed: opt("feed"),
    limit: Number(u.searchParams.get("limit") ?? 500),
  });
  return Response.json({ signals, stats: computeStats(signals) });
}

/** Delete every stored signal, then restart the engine so none stay open in memory. */
export async function DELETE() {
  if (isHosted()) {
    await clearSignals();
    return Response.json({ ok: true });
  }
  const eng = engine();
  await eng.ensureStarted();
  await clearSignals();
  await eng.restart(eng.settings);
  return Response.json({ ok: true });
}
