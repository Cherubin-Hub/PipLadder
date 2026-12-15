/**
 * Create or update the Pip Ladder tables in Supabase. Reads DATABASE_URL from .env.local
 * (never prints it) and runs every file in db/migrations in order. Safe to run again.
 *
 *   npm run db:migrate
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const ROOT = path.resolve(__dirname, "..");
const env = fs.existsSync(path.join(ROOT, ".env.local")) ? fs.readFileSync(path.join(ROOT, ".env.local"), "utf8") : "";
const url = process.env.DATABASE_URL?.trim() || env.match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
if (!url) {
  console.error("DATABASE_URL is not set in .env.local.");
  process.exit(1);
}

(async () => {
  const sql = postgres(url, { prepare: false, ssl: "require", max: 1, onnotice: () => {} });
  try {
    const dir = path.join(ROOT, "db", "migrations");
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
      await sql.unsafe(fs.readFileSync(path.join(dir, f), "utf8"));
      console.log(`applied ${f}`);
    }
    const tables = await sql`select table_name from information_schema.tables where table_schema = 'pip' order by 1`;
    console.log(`tables in schema pip: ${tables.map((t) => t.table_name).join(", ")}`);
  } catch (e) {
    console.error(`Migration failed: ${(e as Error).message}`);
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
})();
