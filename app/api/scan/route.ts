import { isHosted } from "@/lib/server/db";
import { runScan } from "@/lib/server/scan";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** "Scan now" from the dashboard (signed-in users only, enforced by proxy.ts). Uses 1 credit per pair. */
export async function POST() {
  if (!isHosted()) return Response.json({ error: "Scanning on demand is only for hosted mode; the local engine runs continuously." }, { status: 400 });
  return Response.json(await runScan());
}
