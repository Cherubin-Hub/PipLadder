import { describe, expect, it } from "vitest";
import { atr, ema, rsi, swings } from "@/lib/engine/indicators";
import { formatPrice, instrument, roundPrice, toPips } from "@/lib/engine/pips";
import { isWeekend, sessionAt } from "@/lib/engine/sessions";
import type { Candle } from "@/lib/engine/types";

describe("ema", () => {
  it("seeds with SMA and follows a linear series with constant lag", () => {
    const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const e = ema(v, 3);
    expect(e[1]).toBeNaN();
    expect(e[2]).toBeCloseTo(2);
    expect(e[3]).toBeCloseTo(3);
    expect(e[9]).toBeCloseTo(9);
  });
});

describe("rsi (Wilder)", () => {
  // Classic Wilder/StockCharts reference series.
  const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0];
  it("matches the reference values", () => {
    // Exact Wilder math: avgGain 3.34/14, avgLoss 1.40/14 → 70.464. (StockCharts prints
    // 70.53 / 66.32 because its table rounds the intermediate averages.)
    const r = rsi(closes, 14);
    expect(r[13]).toBeNaN();
    expect(r[14]).toBeCloseTo(70.464, 2);
    expect(r[15]).toBeCloseTo(66.25, 1);
  });
  it("is 100 on a pure uptrend", () => {
    const r = rsi(Array.from({ length: 30 }, (_, i) => i), 14);
    expect(r[29]).toBe(100);
  });
});

describe("atr", () => {
  it("equals the constant range when there are no gaps", () => {
    const c: Candle[] = Array.from({ length: 30 }, (_, i) => ({ time: i, open: 10, high: 11, low: 9, close: 10 }));
    const a = atr(c, 14);
    expect(a[12]).toBeNaN();
    expect(a[13]).toBeCloseTo(2);
    expect(a[29]).toBeCloseTo(2);
  });
});

describe("swings", () => {
  it("finds a confirmed fractal high and low", () => {
    const highs = [1, 2, 3, 6, 3, 2, 1, 2, 3];
    const lows = [5, 4, 3, 2, 3, 4, 0.5, 4, 5];
    const c: Candle[] = highs.map((h, i) => ({ time: i, open: h, high: Math.max(h, lows[i]), low: Math.min(h, lows[i]), close: h }));
    const s = swings(c, 2);
    expect(s.some((x) => x.kind === "high" && x.index === 3)).toBe(true);
    expect(s.some((x) => x.kind === "low" && x.index === 6)).toBe(true);
  });
});

describe("pip math", () => {
  it("uses 0.01 for JPY pairs and 0.0001 for USD majors", () => {
    expect(instrument("USD/JPY").pipSize).toBe(0.01);
    expect(instrument("EUR/USD").pipSize).toBe(0.0001);
    expect(toPips("USD/JPY", 0.25)).toBeCloseTo(25);
    expect(toPips("EUR/USD", 0.0025)).toBeCloseTo(25);
  });
  it("handles gold and unknown JPY crosses", () => {
    expect(toPips("XAU/USD", 1.5)).toBeCloseTo(15);
    expect(instrument("CAD/JPY").pipSize).toBe(0.01);
  });
  it("rounds and formats to instrument decimals", () => {
    expect(roundPrice("EUR/USD", 1.0845678)).toBe(1.08457);
    expect(formatPrice("USD/JPY", 151.2)).toBe("151.200");
    expect(formatPrice("XAU/USD", 2380.456)).toBe("2380.46");
  });
});

describe("sessions", () => {
  it("detects the London/NY overlap (DST-aware)", () => {
    // 2026-07-15 13:30 UTC → London 14:30 BST, NY 09:30 EDT
    expect(sessionAt(Date.UTC(2026, 6, 15, 13, 30) / 1000).label).toBe("london-ny-overlap");
    // 2026-01-15 07:30 UTC → London 07:30 GMT only
    expect(sessionAt(Date.UTC(2026, 0, 15, 7, 30) / 1000).label).toBe("london");
    // 2026-01-15 23:00 UTC → Tokyo 08:00 → off-session
    expect(sessionAt(Date.UTC(2026, 0, 15, 23, 0) / 1000).label).toBe("off-session");
  });
  it("blocks Friday 21:00 UTC → Sunday 21:00 UTC", () => {
    expect(isWeekend(Date.UTC(2026, 11, 11, 21, 30) / 1000)).toBe(true); // Fri
    expect(isWeekend(Date.UTC(2026, 11, 12, 12, 0) / 1000)).toBe(true); // Sat
    expect(isWeekend(Date.UTC(2026, 11, 13, 22, 0) / 1000)).toBe(false); // Sun night
    expect(isWeekend(Date.UTC(2026, 11, 14, 10, 0) / 1000)).toBe(false); // Mon
  });
});
