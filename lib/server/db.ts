import "server-only";
import type { Store } from "./store";

export type { SignalQuery, Store } from "./store";

/** Hosted mode: DATABASE_URL is set, data lives in Supabase and an hourly scan replaces the live engine. */
export const isHosted = () => !!process.env.DATABASE_URL?.trim();

let chosen: Promise<Store> | null = null;
/** The storage backend: Supabase Postgres when DATABASE_URL is set, otherwise the local sql.js file. */
export function store(): Promise<Store> {
  chosen ??= isHosted()
    ? import("./db-postgres").then((m) => m.postgresStore)
    : import("./db-sqlite").then((m) => m.sqliteStore);
  return chosen;
}

// Shorthands kept for existing callers.
export const getSettings = async () => (await store()).getSettings();
export const saveSettings = async (s: Parameters<Store["saveSettings"]>[0]) => (await store()).saveSettings(s);
export const upsertSignal = async (s: Parameters<Store["upsertSignal"]>[0]) => (await store()).upsertSignal(s);
export const listSignals = async (q?: Parameters<Store["listSignals"]>[0]) => (await store()).listSignals(q);
export const clearSignals = async () => (await store()).clearSignals();
