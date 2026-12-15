import { handleSchedule } from "@vercel/schedules";
import { runScan } from "@/lib/server/scan";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Private function run by the "hourly-scan" Vercel Schedule (vercel.json). It has a
 * schedule/v1beta trigger, so only Vercel's scheduler can invoke it: no public URL.
 */
export const POST = handleSchedule(async (meta) => {
  const report = await runScan();
  console.log(`[scan] ${meta.name} ${meta.executionId}: ${report.message}`);
});
