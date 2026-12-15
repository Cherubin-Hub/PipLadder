import { isHosted } from "@/lib/server/db";
import { engine } from "@/lib/server/engine";
import { hostedSnapshot } from "@/lib/server/scan";

export const dynamic = "force-dynamic";

/** Dashboard data. Hosted: read from Supabase. Local: the live engine (which also streams via /api/stream). */
export async function GET() {
  return Response.json(isHosted() ? await hostedSnapshot() : await engine().snapshot());
}
