"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { NewsSnapshot } from "../server/news";

/** News for the News page, the dashboard line and the signal card: one shared copy, reloaded every 10 minutes. */
interface NewsState {
  data: NewsSnapshot | null;
  error: string | null;
  /** Unix sec, moved on every 30 seconds so countdowns stay right. 0 before the first load. */
  now: number;
}

const RELOAD_MS = 10 * 60_000;
/** While a result that just came out is still missing. */
const RELOAD_SOON_MS = 60_000;
const TICK_MS = 30_000;

let state: NewsState = { data: null, error: null, now: 0 };
const EMPTY = state;
const listeners = new Set<() => void>();
let users = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let loadedAt = 0;
let loading = false;

function set(patch: Partial<NewsState>) {
  state = { ...state, now: Math.floor(Date.now() / 1000), ...patch };
  listeners.forEach((l) => l());
}

export async function reloadNews() {
  if (loading) return;
  loading = true;
  loadedAt = Date.now();
  try {
    const r = await fetch("/api/news", { cache: "no-store" });
    if (!r.ok) throw new Error(r.status === 401 ? "Your session has ended. Sign in again." : `The server returned an error (HTTP ${r.status}).`);
    set({ data: (await r.json()) as NewsSnapshot, error: null });
  } catch (e) {
    set({ error: e instanceof TypeError ? "Could not reach the server. Check your connection." : (e as Error).message });
  } finally {
    loading = false;
  }
}

function tick() {
  if (Date.now() - loadedAt >= (state.data?.resultsDue ? RELOAD_SOON_MS : RELOAD_MS)) void reloadNews();
  else set({});
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function useNews(): NewsState {
  useEffect(() => {
    if (users++ === 0) {
      tick();
      timer = setInterval(tick, TICK_MS);
      window.addEventListener("focus", tick);
    }
    return () => {
      if (--users > 0) return;
      if (timer) clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}

/** "in 3 h 20 min", "in 2 days", "12 min ago". */
export function whenText(time: number, now: number): string {
  const min = Math.round(Math.abs(time - now) / 60);
  if (min < 1) return "now";
  const h = Math.floor(min / 60);
  const span = min < 60 ? `${min} min` : h < 48 ? `${h} h${h < 12 && min % 60 ? ` ${min % 60} min` : ""}` : `${Math.round(h / 24)} days`;
  return time > now ? `in ${span}` : `${span} ago`;
}

export const clockText = (time: number) => new Date(time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const dayText = (time: number) => new Date(time * 1000).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
/** Local day as "2027-01-08", so days can be compared and sorted. */
export const dayKey = (time: number) => {
  const d = new Date(time * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** "Friday, January 8" for a day key. */
export const keyText = (key: string) => dayText(new Date(`${key}T12:00:00`).getTime() / 1000);
/** The local week around `now`, Sunday to Saturday, as day keys. */
export const weekOf = (now: number) => {
  const d = new Date(now * 1000);
  const shift = (n: number) => dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay() + n, 12).getTime() / 1000);
  return { from: shift(0), to: shift(6) };
};
export const shortTime = (time: number) => new Date(time * 1000).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
