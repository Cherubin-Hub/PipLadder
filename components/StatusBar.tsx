"use client";

import { useState } from "react";
import { fxStore, useFx } from "@/lib/client/store";

const STRATEGY_NAME = { "ema-rsi": "EMA cross + RSI", sr: "Support/resistance", smc: "Smart money" } as const;

export function StatusBar() {
  const stats = useFx((s) => s.stats);
  const status = useFx((s) => s.status);
  const settings = useFx((s) => s.settings);
  const connected = useFx((s) => s.connected);
  const mode = useFx((s) => s.mode);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);

  async function scanNow() {
    setScanning(true);
    setScanNote(null);
    try {
      const r = await fetch("/api/scan", { method: "POST" });
      const j = (await r.json()) as { message?: string; error?: string };
      setScanNote(j.message ?? j.error ?? `HTTP ${r.status}`);
      await fxStore.refresh();
    } catch (e) {
      setScanNote((e as Error).message);
    } finally {
      setScanning(false);
    }
  }

  const dot = !connected ? "bg-short" : status?.level === "error" ? "bg-short" : status?.level === "warn" ? "bg-entry" : "bg-long";
  const clock = status ? new Date(status.clock * 1000).toUTCString().slice(5, 22) + " UTC" : "";

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-rule px-3 py-2 text-sm sm:gap-x-6 sm:px-4">
      <span className="flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
        <span className="text-muted">
          {connected ? (status?.source === "demo" ? "Demo feed" : "Twelve Data") : "Reconnecting"}
          {mode === "hosted" && status?.lastScan ? `, hourly scan, last ${new Date(status.lastScan * 1000).toISOString().slice(11, 16)} UTC` : ""}
        </span>
        {status?.source === "demo" && <span className="price text-xs text-muted">{clock}</span>}
      </span>
      {settings && (
        <span className="text-muted">
          <span className="text-text">{STRATEGY_NAME[settings.strategy]}</span> on {settings.timeframe}
        </span>
      )}
      <Stat label="Win rate" value={stats?.winRate != null ? `${Math.round(stats.winRate * 100)}%` : "–"} />
      <Stat label="Avg result" value={stats?.avgR != null ? `${stats.avgR > 0 ? "+" : ""}${stats.avgR}R` : "–"} />
      <Stat label="Closed" value={stats ? String(stats.closed) : "–"} />
      <Stat label="Open" value={stats ? String(stats.open) : "–"} />
      {mode === "hosted" && (
        <span className="ml-auto flex items-center gap-2">
          {scanNote && <span className="text-xs text-muted" role="status">{scanNote}</span>}
          <button
            type="button"
            onClick={scanNow}
            disabled={scanning}
            title="Runs the hourly scan now. Uses one Twelve Data credit per pair."
            className="min-h-10 rounded border border-rule px-3 text-xs text-muted hover:text-text disabled:opacity-50 lg:min-h-8"
          >
            {scanning ? "Scanning…" : "Scan now"}
          </button>
        </span>
      )}
      {status && status.level !== "ok" && (
        <span className={`basis-full text-xs ${status.level === "error" ? "text-short" : "text-entry"}`} role="status">
          {status.message}
        </span>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-xs text-muted">{label}</span>
      <span className="price">{value}</span>
    </span>
  );
}
