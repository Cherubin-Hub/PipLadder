---
name: forex-analyst
description: Domain rules for this forex signal reader. Use whenever writing, reviewing or debugging trading-strategy code (lib/engine/**), risk/pip math, signal JSON, Twelve Data market-data handling, or the Claude explanation layer (lib/ai/explain.ts); and whenever explaining a generated Entry/SL/TP signal.
---

# Forex Analyst

This app gives **analytical, educational** forex signals: Entry, Stop Loss and Take Profit. It never places trades and is not financial advice. Keep that disclaimer visible in the UI.

## Golden rule: code computes, Claude explains
- Every price (entry, SL, TPs), every indicator value and every R:R comes from **deterministic code in `lib/engine/`**.
- Claude **never invents, adjusts or rounds prices**. In `lib/ai/explain.ts`, Claude receives a finished signal plus an indicator snapshot and returns only `confidence_reason` text, in 1–3 sentences.
- If the LLM call fails or times out (5 seconds or more), use a templated reason. A signal must never wait on the LLM.

## Strategies (the active one is chosen by the user in Settings)
All strategies implement one interface in `lib/engine/strategies/`:
```ts
interface Strategy<P> {
  id: "ema-rsi" | "sr" | "smc" | "liquidity-sweep";
  name: string;
  params: ZodSchema<P>;           // drives the Settings form
  evaluate(candles: Candle[], ctx: EngineCtx, p: P): RawSignal | null;
}
```
Evaluate on **closed candles only**. The forming candle is never used for entries, which prevents repainting.

### 1. EMA Cross + RSI (`ema-rsi`)
- **BUY** when EMA(fast) crosses above EMA(slow) on the last closed bar and RSI(14) is above 50. **SELL** is the mirror: cross below and RSI below 50.
- Defaults: fast 20, slow 50, RSI 14, mid-level 50.
- Structure for the SL: the lowest low (for a BUY) or highest high (for a SELL) of the last `lookback` bars (default 10).

### 2. Support/Resistance (`sr`)
- Zones come from swing highs and lows: a fractal with `swingStrength` bars on each side (default 3). Levels within `0.25×ATR` of each other merge into one zone.
- **Breakout-retest:** a candle closes beyond a zone, then a later candle retests it and closes back on the breakout side.
- **Rejection:** a wick into the zone with the close back outside it, where the wick is at least 50% of the candle range.
- Structure for the SL: the far side of the zone.

### 3. Smart Money Concepts (`smc`)
- **BOS (break of structure):** a close beyond the most recent confirmed swing high (bullish) or swing low (bearish).
- **Order Block:** the last opposite-colored candle before the impulsive move that caused the BOS. The entry is at the OB's 50% level (mean threshold).
- **FVG (fair value gap):** a 3-candle gap where `high[i-2] < low[i]` (bullish) or `low[i-2] > high[i]` (bearish). The entry is at the gap midpoint.
- Only take entries in the BOS direction. An OB or FVG is invalid once price fully closes through it.
- Structure for the SL: beyond the OB or FVG extreme.

### 4. Liquidity Sweep (`liquidity-sweep`)
- Tracks untouched, previously completed liquidity pools: previous day high/low (`usePd`, 17:00 New York close), previous week high/low (`usePw`), Asian range high/low (`useAsia`, 00:00 UTC until London open, intraday ≤ 1h only), equal highs/lows (`useEq`, full-cluster ATR tolerance check), and confirmed fractal swings (`useSwing`). Schema defaults turn all 5 pools on with `reclaimBars = 2`, `useTrendFilter = false`, `useFibLimit = true`, and `limitExpiryBars = 6`.
- Triggers when price pierces a fresh pool by at most `maxBreachAtr × ATR` (default 1.0) and closes back inside within `reclaimBars` (1–3). Each pool fires at most once (must be untouched before the sweep starts). Opposing sweeps on the same bar are skipped.
- Optional structure break (`useStructureBreak`, off by default, on in the 1h setup): the sweep alone gives no signal. A later candle must close beyond the latest swing on the other side that was confirmed when the sweep closed (`breakSwing` = 2 bars each side), within `breakBars` (12), and the move needs a candle body of at least `minDisplacementAtr × ATR` (1.0). The sweep is dropped if price first trades past its extreme. Each sweep confirms on one bar only, so signals never repeat or repaint.
- Optional session levels (`useSessions`, off by default, on in the 1h setup): high and low of the last finished London and New York sessions, intraday ≤ 1h only.
- Optional 15-minute confirmation (`useConfirm15m`, off by default, on in the 1h setup; 30min and 1h charts, only with `useFibLimit`; `lib/engine/confirm.ts`): the signal stays `pending` until a closed 15-minute candle trades at the 50% level and closes back in the trade's direction. Entry is that candle's close, the stop does not move, and TP1/TP2 are measured again from the real entry. Cancelled if price reaches the stop or TP1 first, or at `limitExpiryBars`.
- Optional higher-timeframe EMA trend filter (`useTrendFilter`, `biasFast`/`biasSlow` = 20/50) computed by aggregating the same candle series (e.g., 4h → 1day) with zero extra API calls.
- Structure for the SL: the extreme wick high/low across the full sweep bar(s). Entry: either a pending pullback limit at 50% (`useFibLimit = true`; of the whole move, `(sweep extreme + end of the move) / 2`, after a structure break, else `(high + low) / 2` of the last closed candle; skipping wrong-side closes; unfilled limits cancel at `limitExpiryBars` or TP1, while filled trades run to SL/TP/`expiryBars` via `close_at_valid_until: false`) or market at the close of the reclaim bar (`useFibLimit = false`).

## Risk rules (`lib/engine/risk.ts`, shared by every strategy)
- **Stop loss** = the structure level ∓ `atrBuffer × ATR(14)` (default 1.5).
  - BUY: `SL = structureLow − buffer`. SELL: `SL = structureHigh + buffer`.
- **Risk** = `|entry − SL|`. **TP1** = `entry ± rr1 × risk`, **TP2** = `entry ± rr2 × risk` (defaults rr1 = 2 and rr2 = 3, both configurable).
- **Management and result:** half closes at TP1 and the stop for the other half moves to entry. Result = `½·rr1 + ½·(runner's R)`: +1R when the runner returns to entry and +2.5R at TP2 with the defaults. Never score the full position at both targets.
- **Reject** the signal if:
  - `rr_ratio` (to TP1) is below `minRR` (default 2.0),
  - spread is more than 10% of the risk distance,
  - the time is outside the enabled sessions,
  - an open signal already exists for the same pair and direction (cooldown), or
  - risk is 0 or not finite.
- **Sanity invariants** (assert them and cover them with tests):
  - BUY: `SL < entry < TP1 < TP2`. SELL: `TP2 < TP1 < entry < SL`.

## Sessions (UTC; DST-aware through the London and New York timezones)
- London: 07:00–16:00 Europe/London local time. New York: 08:00–17:00 America/New_York local time.
- The overlap is the intersection of the two. Settings lets the user enable any of London, New York or the overlap.
- No signals from Friday 21:00 UTC through Sunday 21:00 UTC. Flag a weekend gap if the first Monday candle opens more than 1×ATR from Friday's close.

## Pip math (`lib/engine/pips.ts`)
| Instrument | Pip size | Price decimals |
|---|---|---|
| xxx/JPY | 0.01 | 3 |
| Most majors and crosses | 0.0001 | 5 |
| XAU/USD | 0.1 | 2 |
Use a per-instrument config table, never string sniffing inside strategies. `pips = priceDiff / pipSize`. Format prices with the instrument's decimal count.

## Output contract
Every signal must validate against the Zod schema in `lib/engine/schema.ts`:
```json
{
  "id": "uuid",
  "pair": "EUR/USD",
  "timeframe": "15min",
  "strategy": "ema-rsi",
  "direction": "BUY",
  "entry": 1.08452,
  "stop_loss": 1.08210,
  "take_profit_1": 1.08936,
  "take_profit_2": 1.09178,
  "rr_ratio": 2.0,
  "atr": 0.00121,
  "session": "london-ny-overlap",
  "confidence_score": 0.68,
  "confidence_reason": "EMA20 crossed above EMA50 on the closed 15m bar with RSI at 58; SL sits 1.5×ATR below the 10-bar swing low.",
  "created_at": "2026-12-14T13:15:00Z",
  "status": "open"
}
```
`status` is one of `open | tp1 | tp2 | sl | expired`. `confidence_score` is 0–1 and comes from code: strategy-specific confluence points, never the LLM.

## Market data (Twelve Data)
- History comes from `/time_series` (about 500 bars). Live data is a WebSocket price stream where the plan allows it; otherwise `/price` polling within the free-tier budget (about 8 requests/min, 800/day). Check current limits in the docs (use Context7) before changing the client.
- API keys are used **server-side only** and read from `.env.local`. Never send them to the browser.

## Edge-case checklist (check before saying strategy code is done)
- [ ] Uses only closed candles, so no repainting
- [ ] JPY and XAU pip and decimal handling are tested
- [ ] SL/TP ordering invariants hold for BUY and SELL
- [ ] Warm-up: no signal until there are at least `max(slow EMA, ATR, RSI) + lookback` bars
- [ ] Weekend gap and session filter are applied
- [ ] Spread guard is applied
- [ ] Cooldown prevents duplicate open signals
- [ ] The Claude explanation has a timeout and template fallback, and never changes numbers
