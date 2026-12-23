# Pip Ladder: forex signal reader

A local Next.js app that watches forex pairs and produces **Entry, Stop Loss and Take Profit** signals from fixed, testable rules. You pick a setup on the Setups page. An AI model (Claude or Gemini, your choice) writes a short explanation for each signal, but the numbers always come from code.

> Signals are for analysis and education. They are not financial advice, and the app never places trades.

## Run it

Needs Node 20.9 or newer.

```powershell
npm install
npm run dev
```

Open http://localhost:3000. With no keys it runs on a **demo feed**: simulated prices on an accelerated clock (one bar every few seconds), so you can watch signals appear straight away.

To use live data and AI explanations, copy `.env.local.example` to `.env.local` and fill in:

| Variable | What it does |
|---|---|
| `TWELVEDATA_API_KEY` | Live prices from Twelve Data. The free plan allows 8 credits/min and 800/day, so the app spaces requests to stay inside your budget (set it in Settings). |
| `ANTHROPIC_API_KEY` | Claude explanations. You can run `ant auth login` once instead. Without either, a rule-based explanation is used. |
| `GEMINI_API_KEY` | Gemini explanations. Free key from Google AI Studio (aistudio.google.com/apikey). Optional `GEMINI_MODEL` overrides the default `gemini-3.8-flash`. |

Restart `npm run dev` after editing `.env.local`.

## How a signal is made

1. **Bar closes.** Strategies only look at closed candles, so signals never repaint.
2. **Setup**, chosen on the Setups page. Both trade liquidity sweeps: price pokes past a level where stops collect, then closes back inside.
   - *Daily high/low sweep* (default, 4h): a sweep of the previous day's high or low with the daily trend, then a limit order at 50% of that candle.
   - *1h Liquidity sweep*: a sweep with the 4h trend and a structure break, then a 15-minute rejection at the 50% pullback.
3. **Risk layer** (shared): the stop goes beyond the structure level by an ATR buffer, and TP1/TP2 are reward:risk multiples. The signal is rejected if R:R is below the minimum, the spread is too wide, it's outside your sessions or on the weekend, or a signal in the same direction is already open.
4. **Explanation**: the AI provider chosen in Settings (Claude or Gemini) gets the finished signal and writes 1–3 sentences. It can't change any level.
5. **Tracking**: each signal is followed to TP1 (half closes, and the stop for the other half moves to entry), TP2, SL or expiry. Results show as R multiples in History.

## Hosted on Vercel + Supabase

Setting `DATABASE_URL` switches the app to **hosted mode**:

- Signals, candles and settings are stored in Supabase Postgres (schema `pip`, row level security on, not exposed to the Supabase Data API).
- A Vercel Schedule (`hourly-scan` in `vercel.json`) runs a private function every 15 minutes. The first run of each hour is a full scan; the others only check signals waiting for a 15-minute entry confirmation (1 credit per pair that has one, otherwise none). A full scan downloads the latest candles for each pair (1 Twelve Data credit per pair, about 96 a day for 4 pairs), tracks open signals, evaluates the strategy and stores everything. It catches up on missed candles (up to 48) and never processes a candle twice.
- The dashboard loads the stored snapshot and refreshes every minute. **Scan now** runs a scan on demand.
- With `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` set, every page and API route needs a signed-in Supabase user (`proxy.ts`). Create the user in the Supabase dashboard and turn sign-ups off.

Without `DATABASE_URL` the app runs locally exactly as before: the local database and the live engine.

Setup: `npm run db:migrate` creates the tables. `npm run scan` runs one scan from the terminal.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the app |
| `npm test` | Unit tests: indicators, pip math, sessions, risk rules, strategies, tracker |
| `npm run history` | Download real Twelve Data history once into `data/history/` |
| `npm run backtest:settings -- --preset=daily-sweep` | Backtest a setup or your own settings on that history (no credits) |
| `npm run db:migrate` | Create or update the tables in Supabase (reads `DATABASE_URL` from `.env.local`) |
| `npm run scan` | Run one hourly scan now (Supabase if `DATABASE_URL` is set, else the local database) |

## Layout

```
lib/engine/       indicators, pips, sessions, schema, risk, tracker, strategies/
lib/market/       Twelve Data feed, demo feed, synthetic market
lib/server/       engine loop (singleton), SQLite store (sql.js → data/fx.db)
lib/ai/           Claude/Gemini explanation with timeout and template fallback
app/api/stream    Server-Sent Events to the browser
components/       chart (lightweight-charts), signal cards, watchlist, settings
.claude/skills/   forex-analyst (domain rules) and the design/backend skills used to build this
```
"# PipLadder" 
