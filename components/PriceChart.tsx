"use client";

import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef } from "react";
import { fxStore, useFx } from "@/lib/client/store";
import { formatPrice, instrument } from "@/lib/engine/pips";
import type { Signal } from "@/lib/engine/schema";
import type { ListedZone } from "@/lib/server/engine";
import type { Candle } from "@/lib/engine/types";

// Mirrors the @theme tokens in app/globals.css (the chart draws on a canvas, so it needs raw values).
const C = {
  panel: "#15151a",
  grid: "#1c1c22",
  rule: "#26262e",
  text: "#8b8b96",
  long: "#34d399",
  short: "#fb7185",
  entry: "#fbbf24",
  fast: "#7dd3fc",
  slow: "#c4b5fd",
};

const toBar = (c: Candle) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close });

interface Props {
  pair: string;
  focus: Signal | null;
  /** Watch zones for this pair, drawn as dotted boundary lines. */
  zones: ListedZone[];
}

export function PriceChart({ pair, focus, zones }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const fast = useRef<ISeriesApi<"Line"> | null>(null);
  const slow = useRef<ISeriesApi<"Line"> | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const lines = useRef<IPriceLine[]>([]);
  const zoneLines = useRef<IPriceLine[]>([]);
  const version = useFx((s) => s.version);
  const signals = useFx((s) => s.signals);
  const emaLabel = useFx((s) => s.settings?.params["ema-rsi"]);
  const tf = useFx((s) => s.settings?.timeframe);
  const lastPrice = useFx((s) => s.pairs.find((p) => p.pair === pair)?.price ?? null);

  // ---- create chart once
  useEffect(() => {
    if (!box.current) return;
    const ch = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: C.panel }, textColor: C.text, fontFamily: "Inter, system-ui", attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.rule },
      timeScale: { borderColor: C.rule, timeVisible: true, secondsVisible: false, rightOffset: 6 },
      crosshair: { vertLine: { color: "#3a3a45" }, horzLine: { color: "#3a3a45" } },
      // On touch screens a vertical swipe over the chart scrolls the page; horizontal drags still pan.
      handleScroll: { vertTouchDrag: false },
    });
    candles.current = ch.addSeries(CandlestickSeries, {
      // Filled up-candles, hollow down-candles: direction reads by shape as well as colour.
      upColor: C.long,
      downColor: "rgba(0,0,0,0)",
      borderVisible: true,
      borderUpColor: C.long,
      borderDownColor: C.short,
      wickUpColor: C.long,
      wickDownColor: C.short,
    });
    fast.current = ch.addSeries(LineSeries, { color: C.fast, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    slow.current = ch.addSeries(LineSeries, { color: C.slow, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    markers.current = createSeriesMarkers(candles.current, []);
    chart.current = ch;
    return () => {
      ch.remove();
      chart.current = null;
    };
  }, []);

  // ---- load full data for the pair (and after every snapshot/reset)
  useEffect(() => {
    const d = fxStore.chartData.get(pair);
    if (!d || !candles.current) return;
    const inst = instrument(pair);
    const fmt = { type: "price" as const, precision: inst.decimals, minMove: 1 / 10 ** inst.decimals };
    candles.current.applyOptions({ priceFormat: fmt });
    candles.current.setData([...d.candles, ...(d.forming ? [d.forming] : [])].map(toBar));
    fast.current?.setData(d.overlays.fast.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    slow.current?.setData(d.overlays.slow.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    chart.current?.timeScale().scrollToRealTime();
  }, [pair, version]);

  // ---- live updates, no React re-render
  useEffect(() => {
    // Newest bar time drawn. A feed's official closed bar can arrive after ticks have
    // already opened the next candle, so older bars are written as historical updates.
    const d = fxStore.chartData.get(pair);
    let newest = (d?.forming ?? d?.candles.at(-1))?.time ?? 0;
    const put = (c: Candle) => {
      if (!candles.current) return;
      try {
        if (c.time >= newest) {
          candles.current.update(toBar(c));
          newest = c.time;
        } else {
          candles.current.update(toBar(c), true);
        }
      } catch {
        // A stale update racing a data reload; the next snapshot/bar corrects the chart.
      }
    };
    const putLine = (s: ISeriesApi<"Line"> | null, pts: { time: number; value: number }[]) => {
      const p = pts.at(-1);
      if (!s || !p) return;
      const lastLine = s.data().at(-1)?.time as number | undefined;
      try {
        s.update({ time: p.time as UTCTimestamp, value: p.value }, lastLine !== undefined && p.time < lastLine);
      } catch {
        /* see put() */
      }
    };
    const offTick = fxStore.onTick((p, forming) => {
      if (p === pair) put(forming);
    });
    const offBar = fxStore.onBar((p, bar, ov) => {
      if (p !== pair) return;
      put(bar);
      putLine(fast.current, ov.fast);
      putLine(slow.current, ov.slow);
    });
    return () => {
      offTick();
      offBar();
    };
    // Re-run after every snapshot (version) so `newest` matches the freshly loaded data.
  }, [pair, version]);

  // ---- signal markers for this pair
  useEffect(() => {
    const first = fxStore.chartData.get(pair)?.candles[0]?.time ?? 0;
    const ms: SeriesMarker<Time>[] = signals
      .filter((s) => s.pair === pair && s.bar_time >= first)
      .sort((a, b) => a.bar_time - b.bar_time)
      .map((s) => ({
        time: s.bar_time as UTCTimestamp,
        position: s.direction === "BUY" ? "belowBar" : "aboveBar",
        shape: s.direction === "BUY" ? "arrowUp" : "arrowDown",
        color: s.direction === "BUY" ? C.long : C.short,
        text: s.direction === "BUY" ? "Buy" : "Sell",
      }));
    markers.current?.setMarkers(ms);
  }, [signals, pair, version]);

  // ---- entry / SL / TP lines for the focused signal
  useEffect(() => {
    const s = candles.current;
    if (!s) return;
    lines.current.forEach((l) => s.removePriceLine(l));
    lines.current = [];
    if (!focus || focus.pair !== pair) return;
    const mk = (price: number, color: string, title: string, style = LineStyle.Dashed) =>
      s.createPriceLine({ price, color, title, lineStyle: style, lineWidth: 1, axisLabelVisible: true });
    lines.current = [
      mk(focus.take_profit_2, C.long, "TP2"),
      mk(focus.take_profit_1, C.long, "TP1"),
      mk(focus.entry, C.entry, "Entry", LineStyle.Solid),
      mk(focus.stop_loss, C.short, "SL"),
    ];
  }, [focus, pair, version]);

  // ---- watch zone boundaries
  useEffect(() => {
    const s = candles.current;
    if (!s) return;
    zoneLines.current.forEach((l) => s.removePriceLine(l));
    zoneLines.current = [];
    for (const z of zones) {
      if (z.pair !== pair) continue;
      const color = z.direction === "BUY" ? "rgba(52,211,153,0.75)" : "rgba(251,113,133,0.75)";
      const name = z.direction === "BUY" ? "Buy zone" : "Sell zone";
      for (const [price, title] of [[z.hi, z.direction === "BUY" ? name : ""], [z.lo, z.direction === "BUY" ? "" : name]] as const) {
        zoneLines.current.push(s.createPriceLine({ price, color, title, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false }));
      }
    }
  }, [zones, pair, version]);

  // The canvas is invisible to screen readers, so the wrapper carries a text summary of what it shows.
  const f = (v: number) => formatPrice(pair, v);
  const summary = [
    `${pair} ${tf ?? ""} candlestick chart`.replace("  ", " "),
    lastPrice !== null ? `last price ${f(lastPrice)}` : "",
    focus
      ? `${focus.direction === "BUY" ? "buy" : "sell"} signal levels: entry ${f(focus.entry)}, stop ${f(focus.stop_loss)}, TP1 ${f(focus.take_profit_1)}, TP2 ${f(focus.take_profit_2)}`
      : "no signal levels shown",
    zones.length ? `${zones.length} watch zone${zones.length > 1 ? "s" : ""} marked` : "",
  ]
    .filter(Boolean)
    .join("; ");

  return (
    <div className="relative h-full min-h-[280px] w-full sm:min-h-[360px]" role="img" aria-label={summary}>
      <div ref={box} className="absolute inset-0" />
      {emaLabel && (
        <div className="pointer-events-none absolute left-3 top-2 z-10 flex gap-3 text-xs text-muted">
          <span><span style={{ color: C.fast }}>━</span> EMA {emaLabel.fast}</span>
          <span><span style={{ color: C.slow }}>━</span> EMA {emaLabel.slow}</span>
        </div>
      )}
    </div>
  );
}
