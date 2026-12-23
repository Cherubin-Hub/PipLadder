import type { Signal } from "@/lib/engine/schema";

// One wording for each code, shared by the dashboard, the status bar and History.

export const STRATEGY_NAME: Record<Signal["strategy"], string> = {
  // Removed strategies: only on past signals in History.
  "ema-rsi": "EMA cross + RSI",
  sr: "Support/resistance",
  smc: "Smart money",
  "liquidity-sweep": "Liquidity sweep",
};

export const STATUS_TEXT: Record<Signal["status"], string> = {
  pending: "Pending",
  cancelled: "Cancelled",
  open: "Open",
  tp1: "TP1 hit",
  tp2: "TP2 hit",
  sl: "Stopped out",
  expired: "Expired",
};

const SETUP_TEXT: Record<string, string> = {
  ob: "order block",
  fvg: "fair value gap",
  "breakout-retest": "breakout and retest",
  rejection: "rejection",
  "ema-cross": "EMA cross",
  "pd-sweep": "previous day sweep",
  "pw-sweep": "previous week sweep",
  "asia-sweep": "Asian range sweep",
  "london-sweep": "London session sweep",
  "newyork-sweep": "New York session sweep",
  "eq-sweep": "equal-level sweep",
  "swing-sweep": "swing sweep",
};

const SESSION_TEXT: Record<string, string> = {
  london: "London session",
  newyork: "New York session",
  "london-ny-overlap": "London/New York overlap",
  asia: "Asia session",
  "off-session": "outside the main sessions",
};

export const setupText = (code: string) => SETUP_TEXT[code] ?? code.replaceAll("-", " ");
export const sessionText = (code: string) => SESSION_TEXT[code] ?? code.replaceAll("-", " ");
