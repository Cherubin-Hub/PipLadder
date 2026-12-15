import { ema, rsi } from "../indicators";
import { EmaRsiParams } from "../schema";
import type { Strategy } from "./index";

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export const emaRsi: Strategy<EmaRsiParams> = {
  id: "ema-rsi",
  name: "EMA Cross + RSI",
  summary: "Fast EMA crosses the slow EMA on a closed bar, confirmed by RSI on the same side of its midline.",
  params: EmaRsiParams,
  fields: [
    { key: "fast", label: "Fast EMA", type: "int", min: 2, max: 200 },
    { key: "slow", label: "Slow EMA", type: "int", min: 3, max: 400 },
    { key: "rsiPeriod", label: "RSI period", type: "int", min: 2, max: 50 },
    { key: "rsiMid", label: "RSI midline", type: "number", min: 30, max: 70, step: 1 },
    { key: "lookback", label: "Swing lookback (SL)", type: "int", min: 3, max: 50, help: "Bars scanned for the stop's swing low/high" },
  ],
  warmup: (p) => Math.max(p.slow, p.rsiPeriod) + p.lookback + 2,

  evaluate(c, ctx, p) {
    if (p.fast >= p.slow) return null;
    const i = c.length - 1;
    if (i < this.warmup(p)) return null;
    const closes = c.map((b) => b.close);
    const ef = ema(closes, p.fast);
    const es = ema(closes, p.slow);
    const r = rsi(closes, p.rsiPeriod);
    if ([ef[i], ef[i - 1], es[i], es[i - 1], r[i]].some((v) => !Number.isFinite(v))) return null;

    const crossUp = ef[i - 1] <= es[i - 1] && ef[i] > es[i];
    const crossDown = ef[i - 1] >= es[i - 1] && ef[i] < es[i];
    const buy = crossUp && r[i] > p.rsiMid;
    const sell = crossDown && r[i] < p.rsiMid;
    if (!buy && !sell) return null;

    const window = c.slice(i - p.lookback + 1, i + 1);
    const structureLevel = buy
      ? Math.min(...window.map((b) => b.low))
      : Math.max(...window.map((b) => b.high));

    const slopeUp = es[i] > es[i - 5];
    const trendAligned = buy ? slopeUp : !slopeUp;
    const rsiStrength = clamp01(Math.abs(r[i] - p.rsiMid) / 25);
    const confluence = clamp01(0.4 + 0.3 * rsiStrength + (trendAligned ? 0.2 : 0));

    return {
      direction: buy ? "BUY" : "SELL",
      entry: c[i].close,
      structureLevel,
      confluence,
      setup: "ema-cross",
      notes: [
        `EMA${p.fast} crossed ${buy ? "above" : "below"} EMA${p.slow} on the closed bar`,
        `RSI(${p.rsiPeriod}) ${r[i].toFixed(1)} ${buy ? ">" : "<"} ${p.rsiMid}`,
        trendAligned ? `slow EMA slope agrees` : `slow EMA slope still against the cross`,
        `stop anchored to the ${p.lookback}-bar swing ${buy ? "low" : "high"}`,
      ],
      indicators: {
        [`ema${p.fast}`]: ef[i],
        [`ema${p.slow}`]: es[i],
        rsi: r[i],
        atr: ctx.atr[i],
      },
    };
  },
};
