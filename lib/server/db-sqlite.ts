import "server-only";
import fs from "node:fs";
import path from "node:path";
import initSqlJs, { type Database } from "sql.js";
import { STARTING_SETTINGS } from "../engine/presets";
import { SettingsSchema, SignalSchema, type Settings, type Signal } from "../engine/schema";
import { restateResult } from "../engine/tracker";
import type { Candle } from "../engine/types";
import type { SignalQuery, Store } from "./store";

/**
 * SQLite via sql.js (WebAssembly, no native build). The DB lives in memory and is
 * flushed to data/fx.db shortly after every write.
 */
const DATA_DIR = path.join(process.cwd(), "data");
// PIP_DB_FILE lets tests and scripts use a scratch database instead of data/fx.db.
const DB_FILE = process.env.PIP_DB_FILE ? path.resolve(process.env.PIP_DB_FILE) : path.join(DATA_DIR, "fx.db");

let dbPromise: Promise<Database> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function open(): Promise<Database> {
  const SQL = await initSqlJs({
    locateFile: (f) => path.join(process.cwd(), "node_modules", "sql.js", "dist", f),
  });
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const db = fs.existsSync(DB_FILE) ? new SQL.Database(fs.readFileSync(DB_FILE)) : new SQL.Database();
  db.run(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS signals (
      id TEXT PRIMARY KEY,
      pair TEXT NOT NULL,
      strategy TEXT NOT NULL,
      status TEXT NOT NULL,
      active INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_signals_created ON signals(created_at);
    CREATE INDEX IF NOT EXISTS idx_signals_active ON signals(active);
    CREATE TABLE IF NOT EXISTS candles (
      pair TEXT NOT NULL, timeframe TEXT NOT NULL, time INTEGER NOT NULL,
      open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL,
      PRIMARY KEY (pair, timeframe, time)
    );
    CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
  `);
  return db;
}

/**
 * Bring an existing database up to date. Runs once per loaded copy of this module, so a
 * connection opened by older code (kept on globalThis across hot reloads) is upgraded too.
 */
let migrated = false;
function migrate(d: Database) {
  if (migrated) return;
  // Every row stored before the feed column existed came from the demo feed.
  const cols = d.exec("PRAGMA table_info(signals)")[0]?.values.map((r) => String(r[1])) ?? [];
  if (!cols.includes("feed")) d.run("ALTER TABLE signals ADD COLUMN feed TEXT NOT NULL DEFAULT 'demo'");
  migrated = true;
}

async function db(): Promise<Database> {
  const g = globalThis as unknown as { __fxDb?: Promise<Database> };
  g.__fxDb ??= dbPromise ??= open();
  const d = await g.__fxDb;
  migrate(d);
  return d;
}

function scheduleFlush(d: Database) {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    fs.writeFileSync(DB_FILE, Buffer.from(d.export()));
  }, 500);
}

async function getSettings(): Promise<Settings> {
  const d = await db();
  const r = d.exec("SELECT value FROM settings WHERE key = 'app'");
  if (!r.length) return STARTING_SETTINGS;
  const parsed = SettingsSchema.safeParse(JSON.parse(String(r[0].values[0][0])));
  return parsed.success ? parsed.data : STARTING_SETTINGS;
}

async function saveSettings(s: Settings) {
  const d = await db();
  d.run("INSERT INTO settings(key, value) VALUES('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify(s)]);
  scheduleFlush(d);
}

async function upsertSignal(s: Signal) {
  const valid = SignalSchema.parse(s);
  const d = await db();
  d.run(
    `INSERT INTO signals(id, pair, strategy, status, active, created_at, feed, json) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET status = excluded.status, active = excluded.active, json = excluded.json`,
    [valid.id, valid.pair, valid.strategy, valid.status, valid.active ? 1 : 0, valid.created_at, valid.feed, JSON.stringify(valid)],
  );
  scheduleFlush(d);
}

async function listSignals(q: SignalQuery = {}): Promise<Signal[]> {
  const d = await db();
  const where: string[] = [];
  const args: (string | number)[] = [];
  const filters: [string, string | undefined][] = [
    ["pair", q.pair],
    ["strategy", q.strategy],
    ["status", q.status],
    ["feed", q.feed],
  ];
  for (const [col, val] of filters) {
    if (!val) continue;
    where.push(`${col} = ?`); // column names are fixed above; values are bound parameters
    args.push(val);
  }
  if (q.activeOnly) where.push("active = 1");
  const sql = `SELECT json FROM signals ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT ?`;
  args.push(Math.min(q.limit ?? 200, 5000));
  const stmt = d.prepare(sql);
  stmt.bind(args);
  const out: Signal[] = [];
  while (stmt.step()) {
    const raw = JSON.parse(String(stmt.get()[0]));
    // Fill defaults (such as feed) without letting one odd row break the whole list.
    const parsed = SignalSchema.safeParse(raw);
    out.push(restateResult(parsed.success ? parsed.data : { feed: "demo", ...raw }));
  }
  stmt.free();
  return out;
}

async function clearSignals() {
  const d = await db();
  d.run("DELETE FROM signals");
  scheduleFlush(d);
}

async function saveCandles(pair: string, timeframe: string, candles: Candle[]) {
  const d = await db();
  const stmt = d.prepare(
    `INSERT INTO candles(pair, timeframe, time, open, high, low, close) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(pair, timeframe, time) DO UPDATE SET open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close`,
  );
  for (const c of candles) stmt.run([pair, timeframe, c.time, c.open, c.high, c.low, c.close]);
  stmt.free();
  scheduleFlush(d);
}

async function getCandles(pair: string, timeframe: string, limit: number): Promise<Candle[]> {
  const d = await db();
  const stmt = d.prepare("SELECT time, open, high, low, close FROM candles WHERE pair = ? AND timeframe = ? ORDER BY time DESC LIMIT ?");
  stmt.bind([pair, timeframe, limit]);
  const out: Candle[] = [];
  while (stmt.step()) {
    const [time, open, high, low, close] = stmt.get().map(Number);
    out.push({ time, open, high, low, close });
  }
  stmt.free();
  return out.reverse();
}

async function getState<T>(key: string): Promise<T | null> {
  const d = await db();
  const stmt = d.prepare("SELECT value FROM state WHERE key = ?");
  stmt.bind([key]);
  const v = stmt.step() ? (JSON.parse(String(stmt.get()[0])) as T) : null;
  stmt.free();
  return v;
}

async function setState(key: string, value: unknown) {
  const d = await db();
  d.run("INSERT INTO state(key, value, updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [
    key,
    JSON.stringify(value),
    Math.floor(Date.now() / 1000),
  ]);
  scheduleFlush(d);
}

async function acquireLease(name: string, seconds: number): Promise<boolean> {
  const d = await db();
  const now = Math.floor(Date.now() / 1000);
  const key = `lease:${name}`;
  const cur = await getState<number>(key);
  if (cur !== null && cur > now) return false;
  d.run("INSERT INTO state(key, value, updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [key, JSON.stringify(now + seconds), now]);
  scheduleFlush(d);
  return true;
}

async function releaseLease(name: string) {
  await setState(`lease:${name}`, 0);
}

/** Write pending changes now (scripts exit before the delayed flush would run). */
async function flush() {
  if (!flushTimer) return;
  clearTimeout(flushTimer);
  flushTimer = null;
  const d = await db();
  fs.writeFileSync(DB_FILE, Buffer.from(d.export()));
}

export const sqliteStore: Store = {
  kind: "sqlite",
  getSettings,
  saveSettings,
  upsertSignal,
  listSignals,
  clearSignals,
  saveCandles,
  getCandles,
  getState,
  setState,
  acquireLease,
  releaseLease,
  flush,
};
