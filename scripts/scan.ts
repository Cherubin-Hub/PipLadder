/**
 * Run one hourly scan from the terminal, against Supabase when DATABASE_URL is set in
 * .env.local, otherwise against the local database. Uses 1 Twelve Data credit per pair.
 *
 *   npm run scan
 */
import fs from "node:fs";
import path from "node:path";

const envFile = path.resolve(__dirname, "..", ".env.local");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && m[2].trim() && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

(async () => {
  const { trustSystemCertificates } = await import("../lib/server/system-ca");
  trustSystemCertificates();
  const { runScan } = await import("../lib/server/scan");
  const { store } = await import("../lib/server/db");
  console.log(`storage: ${(await store()).kind}`);
  const r = await runScan();
  console.log(r);
  process.exit(r.ok ? 0 : 1);
})();
