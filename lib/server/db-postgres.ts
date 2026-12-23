import "server-only";
import postgres from "postgres";
import { STARTING_SETTINGS } from "../engine/presets";
import { SettingsSchema, SignalSchema, type Settings, type Signal } from "../engine/schema";
import { restateResult } from "../engine/tracker";
import type { Candle } from "../engine/types";
import type { SignalQuery, Store } from "./store";

/**
 * Supabase Postgres through the transaction pooler (port 6543). Prepared statements and
 * pipelining are off, as the pooler requires. One small pool per server instance, reused across requests.
 */
function sql() {
  const g = globalThis as unknown as { __pipSql?: postgres.Sql };
  g.__pipSql ??= postgres(process.env.DATABASE_URL!, {
    prepare: false,
    // Supabase's transaction pooler hangs on pipelined queries: one query per connection at a
    // time, and time out instead of hanging if the pooler ever stops answering.
    max_pipeline: 1,
    query_timeout: 20,
    queue_timeout: 30,
    max: 5,
    idle_timeout: 20,
    connect_timeout: 15,
    ssl: "require",
    onnotice: () => {},
  });
  return g.__pipSql;
}

async function getSettings(): Promise<Settings> {
  const rows = await sql()`select value from pip.settings where key = 'app'`;
  if (!rows.length) return STARTING_SETTINGS;
  const parsed = SettingsSchema.safeParse(rows[0].value);
  return parsed.success ? parsed.data : STARTING_SETTINGS;
}

async function saveSettings(s: Settings) {
  const v = sql().json(JSON.parse(JSON.stringify(s)));
  await sql()`insert into pip.settings (key, value) values ('app', ${v})
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

async function upsertSignal(s: Signal) {
  const x = SignalSchema.parse(s);
  const data = sql().json(JSON.parse(JSON.stringify(x)));
  await sql()`insert into pip.signals (id, pair, strategy, status, active, feed, created_at, data)
    values (${x.id}, ${x.pair}, ${x.strategy}, ${x.status}, ${x.active}, ${x.feed}, ${x.created_at}, ${data})
    on conflict (id) do update set status = excluded.status, active = excluded.active, data = excluded.data`;
}

async function listSignals(q: SignalQuery = {}): Promise<Signal[]> {
  const db = sql();
  const conds = [
    q.pair ? db`pair = ${q.pair}` : null,
    q.strategy ? db`strategy = ${q.strategy}` : null,
    q.status ? db`status = ${q.status}` : null,
    q.feed ? db`feed = ${q.feed}` : null,
    q.activeOnly ? db`active` : null,
  ].filter((c) => c !== null);
  const where = conds.length ? conds.reduce((acc, c, i) => (i === 0 ? db`where ${c}` : db`${acc} and ${c}`), db``) : db``;
  const rows = await db`select data from pip.signals ${where} order by created_at desc limit ${Math.min(q.limit ?? 200, 5000)}`;
  return rows.map((r) => {
    const parsed = SignalSchema.safeParse(r.data);
    return restateResult(parsed.success ? parsed.data : (r.data as Signal));
  });
}

async function clearSignals() {
  await sql()`delete from pip.signals`;
}

async function saveCandles(pair: string, timeframe: string, candles: Candle[]) {
  if (!candles.length) return;
  const rows = candles.map((c) => ({ pair, timeframe, time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));
  const db = sql();
  for (let i = 0; i < rows.length; i += 500) {
    await db`insert into pip.candles ${db(rows.slice(i, i + 500))}
      on conflict (pair, timeframe, time) do update
      set open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close`;
  }
}

async function getCandles(pair: string, timeframe: string, limit: number): Promise<Candle[]> {
  const rows = await sql()`select time, open, high, low, close from pip.candles
    where pair = ${pair} and timeframe = ${timeframe} order by time desc limit ${limit}`;
  return rows
    .map((r) => ({ time: Number(r.time), open: Number(r.open), high: Number(r.high), low: Number(r.low), close: Number(r.close) }))
    .reverse();
}

async function getState<T>(key: string): Promise<T | null> {
  const rows = await sql()`select value from pip.state where key = ${key}`;
  return rows.length ? (rows[0].value as T) : null;
}

async function setState(key: string, value: unknown) {
  const v = sql().json(JSON.parse(JSON.stringify(value ?? null)));
  await sql()`insert into pip.state (key, value) values (${key}, ${v})
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

async function acquireLease(name: string, seconds: number): Promise<boolean> {
  const key = `lease:${name}`;
  const until = Math.floor(Date.now() / 1000) + seconds;
  const v = sql().json(until);
  // Inserts, or takes over an expired lease; returns nothing if a live lease exists.
  const rows = await sql()`insert into pip.state (key, value) values (${key}, ${v})
    on conflict (key) do update set value = excluded.value, updated_at = now()
    where (pip.state.value #>> '{}')::bigint < extract(epoch from now())
    returning key`;
  return rows.length > 0;
}

async function releaseLease(name: string) {
  await setState(`lease:${name}`, 0);
}

export const postgresStore: Store = {
  kind: "postgres",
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
  flush: async () => {},
};
