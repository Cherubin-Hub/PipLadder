"use client";

import { useState } from "react";
import { fxStore, useFx } from "@/lib/client/store";
import { STRATEGY_NAME } from "@/lib/client/labels";

export function StatusBar() {
  const status = useFx((s) => s.status);
  const settings = useFx((s) => s.settings);
  const connected = useFx((s) => s.connected);
  const mode = useFx((s) => s.mode);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);

  async function scanNow() {
    setScanning(true);
    setScanNote("Can take a minute or more.");
    try {
      const r = await fetch("/api/scan", { method: "POST" });
      // A timeout answers with an HTML page, not JSON.
      const j = (await r.json().catch(() => null)) as { message?: string; error?: string } | null;
      setScanNote(j?.message ?? j?.error ?? `The scan did not finish (HTTP ${r.status}). Showing the latest saved prices.`);
    } catch {
      setScanNote("Could not reach the server. Check your connection.");
    } finally {
      // Also after a failure: some pairs may have been updated before it stopped.
      await fxStore.refresh();
      setScanning(false);
    }
  }

  const dot = !connected ? "bg-short" : status?.level === "error" ? "bg-short" : status?.level === "warn" ? "bg-entry" : "bg-long";
  const clock = status ? new Date(status.clock * 1000).toUTCString().slice(5, 22) + " UTC" : "";
  const pill = "inline-flex min-h-8 items-center gap-2 rounded-full border border-rule bg-panel px-3 text-xs text-muted";

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 pb-3 sm:px-5">
      <span className={pill}>
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
        <span>
          {connected ? (status?.source === "demo" ? "Demo feed" : "Live, Twelve Data") : "Reconnecting"}
          {mode === "hosted" && status?.lastScan ? `, hourly scan, last ${new Date(status.lastScan * 1000).toISOString().slice(11, 16)} UTC` : ""}
        </span>
        {status?.source === "demo" && <span className="price">{clock}</span>}
      </span>
      {settings && (
        <span className={pill}>
          <span className="font-semibold text-text">{STRATEGY_NAME[settings.strategy]}</span> on {settings.timeframe}
        </span>
      )}
      {mode === "hosted" && (
        <span className="ml-auto flex items-center gap-2">
          {scanNote && <span className="text-xs text-muted" role="status">{scanNote}</span>}
          <button
            type="button"
            onClick={scanNow}
            disabled={scanning}
            title="Runs the hourly scan now. Uses one Twelve Data credit per pair."
            className="min-h-10 rounded-full border border-rule bg-panel px-4 text-xs font-semibold text-body hover:border-rule-strong hover:text-text disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-8"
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
