# Pip Ladder: guide for AI agents

Read this before changing anything. It tells you what this app is, how it is built and which rules to keep.

**Keep this file current.** If your change makes something here wrong or incomplete, update this file in the same change. This includes a new page, route, script, setting, strategy, environment variable or rule. You may edit any part of it except the `nextjs-agent-*` blocks at the bottom, which `next dev` rewrites. Keep it short and factual, and never put secrets, keys or machine-specific paths in it, because the repository is public.

## What the app is

Pip Ladder is a forex signal reader. It watches currency pairs and gold, and gives **Entry, Stop Loss and Take Profit** levels from fixed, testable rules.

- It is for analysis and education. It never places trades and is not financial advice. Keep that disclaimer visible in the UI and in any explanation of a signal.
- **Code computes, AI explains.** Every price, indicator value and reward:risk comes from deterministic code in `lib/engine/`. The AI model (Claude or Gemini, chosen in Settings) only writes 1–3 sentences about a finished signal and can never change a level. If the AI call fails or is slow, a template text is used, so a signal never waits on it.
- Strategies use **closed candles only**, so signals never repaint.
- For the trading rules (strategies, risk, sessions, pip math, output contract), load the `forex-analyst` skill in `.claude/skills/forex-analyst/SKILL.md` before touching `lib/engine/**`, `lib/market/**` or `lib/ai/explain.ts`.

## Features

- **Signals** (dashboard and History): the active strategy runs on every closed candle. Each signal is tracked to TP1 (half closes there and the stop for the other half moves to entry), TP2, the stop or expiry. Its result in R counts both halves: with 2R and 3R targets, +1R if the second half returns to entry and +2.5R at TP2 (`TP1_SHARE` in `lib/engine/tracker.ts`). Signals stored before this rule have no `scoring` field; `restateResult` converts them when either storage backend reads them.
- **Setups** (`/setups`, `lib/engine/presets.ts`): backtested combinations of strategy, timeframe, sessions and risk. Choosing one saves it to Settings at once, with Undo. It keeps the user's pairs, data source, credits and AI settings. There is one, `intraday-sweep` (1h), which is also used when nothing is saved (`STARTING_SETTINGS`). The 4h `daily-sweep` was removed in December 2026 because the owner wanted the 1h setup only; settings saved with it keep working as the user's own settings.
- **News** (`/news`, `lib/engine/news.ts`): a month calendar (red days have high-impact news for the watched pairs) beside the week's events with actual, forecast and previous numbers, Fed and ECB headlines, how far each pair moved after a high-impact release, and a guide to how news moves price. The dashboard shows the next high-impact event for the selected pair, and active signals carry a warning when one is close. News is a **risk warning, never a direction**: never turn it into a buy or sell. Red (`impact`) marks big news only. An optional pause (Settings, off by default) holds back new signals from 30 minutes before to 60 minutes after high-impact news; it does not cancel orders already waiting.

## Stack

- Next.js 16 (App Router) with React 19 and TypeScript. Read the Next.js note at the bottom of this file first.
- Tailwind CSS 4, with a dark UI. The interface text is in English: plain words, sentence case, no jargon without an explanation.
- zod v4 for every schema (`lib/engine/schema.ts`), and vitest for tests.
- Charts: `lightweight-charts`.
- Market data: Twelve Data (`lib/market/twelvedata.ts`), or a demo feed with simulated prices when there is no key.
- News: Forex Factory's free weekly calendar file, the Fed and ECB RSS feeds, and official statistics for the actual results: FRED for the US, ONS and Bank of England for the UK (`lib/server/news.ts`). No key needed.
- Node **24** (`engines` in `package.json`).

## Two ways it runs

| | Local | Hosted |
|---|---|---|
| When | `DATABASE_URL` is not set | `DATABASE_URL` is set |
| Storage | sql.js file `data/fx.db` | Supabase Postgres, schema `pip` |
| Engine | A live loop in the server process (`lib/server/engine.ts`), streamed to the browser over SSE (`app/api/stream`) | The `hourly-scan` Vercel Schedule (`vercel.json`) calls `app/api/cron/scan`, which runs `lib/server/scan.ts` every 15 minutes: a full scan in the first run of each hour, otherwise only the 15-minute entry checks for signals that wait for one |
| Saving settings | Restarts the engine | The next hourly scan uses them |
| Login | Open | Supabase Auth through `proxy.ts`: pages redirect to `/login`, API routes answer 401 |

`lib/server/db.ts` picks the storage backend. Both implement the `Store` interface in `lib/server/store.ts`, so a storage change must be made in both `db-sqlite.ts` and `db-postgres.ts`. Database changes go in a new file in `db/migrations/`, applied with `npm run db:migrate`.

**Supabase:** the tables live in the `pip` schema. That schema is not exposed to the Supabase Data API, and every table has row level security on with no policies. The app reaches the data only from the server through `DATABASE_URL`. A new table needs the same treatment in its migration. Users are created in the Supabase dashboard, and sign-ups stay off.

## Environment variables

Set them in `.env.local` (git-ignored) and in the Vercel project. `.env.local.example` lists them with comments. All are optional: with none, the app runs locally on the demo feed with template explanations.

| Variable | Purpose |
|---|---|
| `TWELVEDATA_API_KEY` | Live prices. Without it, the demo feed is used. |
| `ANTHROPIC_API_KEY` | Claude explanations. Locally, `ant auth login` can stand in for it. |
| `ANTHROPIC_MODEL` | Optional Claude model override (default in `lib/ai/explain.ts`). |
| `GEMINI_API_KEY` | Gemini explanations. With `aiProvider: "auto"`, Claude is used if its key is set, otherwise Gemini. |
| `GEMINI_MODEL` | Optional Gemini model override. |
| `DATABASE_URL` | Supabase Postgres (transaction pooler). Turns on hosted mode. |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Turn on the login gate. |
| `PIP_DB_FILE` | Local mode only: use another sql.js file instead of `data/fx.db`, for tests and scripts. |

A new variable must be added to `.env.local.example` (name and comment only, no value) and to this table.

## Where things are

```
app/                pages: / (dashboard), /news, /history, /setups, /settings, /login
app/api/            settings, signals, snapshot, news, scan, stream (SSE), cron/scan (scheduled, private)
components/         one file per UI piece (SignalCard, SignalList, Watchlist, TrackRecord, SettingsForm, SetupsPage, NewsPage, NewsCalendar, NewsNotice, Nav, skeletons)
lib/engine/         pure, testable logic: indicators, pips, sessions, risk, tracker, strategies/,
                    trend (higher-timeframe EMA trend), confirm (15-minute entries), presets (the tested setups on /setups), schema (zod)
                    news (calendar parsing, pause, reactions), newsGuide (plain names, explanations and measured numbers),
                    newsResults (actual results from official statistics), newsDates (planned dates for the year)
lib/market/         Twelve Data feed, demo feed, synthetic market
lib/server/         engine loop, hourly scan, news download and cache, storage backends
lib/client/         browser state (store), news hook (news), wording (labels), shared classes (ui)
lib/ai/explain.ts   Claude/Gemini explanation with timeout and template fallback
lib/supabase/       Supabase client and config for login
scripts/            backtest, history download, past-news download and study, db migration, one-off scan
tests/              vitest unit tests
proxy.ts            login gate (this Next.js version uses proxy.ts, not middleware.ts)
```

Settings flow: `GET /api/settings` returns `{settings, meta}`, `PUT /api/settings` validates and saves. `SettingsSchema.parse` fills in defaults for missing fields, so a new setting needs a default.

## How to add things

**A setting**
1. Add it to `SettingsSchema` in `lib/engine/schema.ts` **with a default**, so settings already saved keep working.
2. Add validation for any rule between fields in `PUT` in `app/api/settings/route.ts`.
3. Add the control to `components/SettingsForm.tsx`, with a short plain-English help line.
4. Use it in the engine. If it changes signals, check that the live engine (`lib/server/engine.ts`), the hourly scan (`lib/server/scan.ts`) and the backtests all read it.

**A strategy**
1. Add its id to `STRATEGY_IDS` and its params schema (with defaults) to `lib/engine/schema.ts`. Add the params to `SettingsSchema.params`.
2. Write it in `lib/engine/strategies/<id>.ts`, implementing `Strategy<P>` from `strategies/index.ts`: `params`, `fields` (these build the Settings form), `warmup` and `evaluate`. Use closed candles only, and return a structure level for the stop. The shared risk layer sets the stop, targets and filters.
3. Register it in `STRATEGIES` in `strategies/index.ts`, and add its name to `STRATEGY_NAME` in `lib/client/labels.ts`.
4. Add tests, run it with `npm run backtest:settings` on the cached history, and report the results with their weak spots.
5. Update the `forex-analyst` skill and this file.

**A setup:** add it to `PRESETS` in `lib/engine/presets.ts`. Give its numbers from `npm run backtest:settings -- --preset=<id>`, and explain in its text why it works and where it is weak.

**A page:** add it under `app/`, and add a link in `components/Nav.tsx`. The header must still fit at 320px wide (on phones the links have their own row, and five fit). `proxy.ts` protects new pages automatically.

## Commands

| Command | Use |
|---|---|
| `npm run dev` | Start the app at http://localhost:3000 |
| `npm test` | Unit tests (must pass before any commit) |
| `npx tsc --noEmit` and `npm run lint` | Type check and lint (must pass before any commit) |
| `npm run history` | Download real history into `data/history/` (keeps files already there; `--refresh` replaces them and costs about 160 credits) |
| `npm run backtest:settings` | Compare your settings, or a setup with `--preset=<id>`, with the defaults |
| `npm run backtest:settings -- --preset=<id> --news=on` | Compare a setup with and without the news pause (`--newsbefore=30 --newsafter=60`), only up to where the past news ends |
| `npm run news:history` | Download past news dates once (68 MB, checked by SHA-256) and keep a small file in `data/news/` |
| `npm run news:study` | Reproduce the numbers in the News page guide |
| `npm run db:migrate` | Apply `db/migrations/` to Supabase |
| `npm run scan` | Run one scan now |

## Rules

**Safety and privacy**
- The GitHub repository is **public**, and a push to `main` deploys production on Vercel. Commit or push only when the person you work for asks.
- Never print, log or commit secrets. Keys live in `.env.local`, which is git-ignored. `.env.local.example` lists the names only.
- Do not commit `.claude/launch.json`. It holds local machine settings.
- Never enter passwords for the user. When a sign-in is needed, the user signs in.
- A local dev server may point at the real Supabase database. In browser tests, do not save settings or write data for real: intercept or mock the request.

**Data and backtests**
- Twelve Data credits are limited (free plan: 8 a minute, 800 a day). Backtests and experiments use the cached history in `data/history/`. Do not download history unless the user asks.
- The 1h history covers Oct 2020 to Dec 2026, the 15min and 4h history Nov 2020 to Dec 2026 (4h before 2024 is built from the 1h candles, on Twelve Data's own 4h start times). Judge 1h ideas on all of it: the first version of `intraday-sweep` made +0.12R a trade on the last 14 months, which its rules were chosen on, and lost 0.19R a trade on the five years before. The current rules (4h trend, session levels, 15-minute confirmation) follow the owner's chosen method, not a backtest: over six years they lost 0.12R a trade with confirmation (217 trades, all four pairs negative) and 0.15R without it (317 trades). Four extra filters were tested one at a time (rules fixed first, chosen on signals before 2024, checked on 2024 to 2026) and none was adopted: room to the next liquidity level (-0.09R, then +0.06R), daily EMA trend (+0.04R, then -0.24R), lower/upper half of the 5-day range (+0.15R, then -0.12R; 45 trades) and fair value gap entry (+0.05R, then -0.22R). Those years are now used up for choosing rules for this setup. The removed `daily-sweep` (4h, previous day high/low, daily trend, 50% limit entry) made -0.01R (±0.13) a trade over six years (392 trades). With a market entry at the candle close it made +0.06R (±0.09, 773 trades), and +0.04R (±0.12) on the years before May 2024 that it was not tuned on: small, not proven. Test a new rule on years it was not tuned on before trusting it.
- **News pause, tested once** with the rule fixed first (30 minutes before, 60 after), Nov 2020 to Apr 2025: `daily-sweep` 289 trades at 0.00R became 274 at 0.00R (biggest drop 15.9R, then 18.3R); `intraday-sweep` 171 trades at -0.11R became 140 at -0.07R (22.9R, then 16.2R). Not proven, so it stays off by default. Worse fills at the release are not modelled. Don't tune the minutes on these years.
- **Past news** (`data/news/`, git-ignored, never commit it): a third-party copy of the Forex Factory calendar up to April 2025. Its times are partly wrong or missing; `scripts/download-news.ts` repairs what it can and leaves out what it can't (665 high-impact rows, mostly speeches). Use it for these studies only.
- **The guide's numbers** live in `STUDY` in `lib/engine/newsGuide.ts` and must match `npm run news:study`.
- Present a backtest result with its trade count, win rate, average R, biggest drop and test period, plus its weak spots. A past result does not promise future ones.
- A new or changed setup in `lib/engine/presets.ts` must have numbers you reproduced with `npm run backtest:settings -- --preset=<id>`. Keep `tests/presets.test.ts` passing.

**Code**
- Keep engine code pure and shared: the live engine, the hourly scan and the backtests call the same functions.
- **News data** (`lib/server/news.ts`): downloaded on the server at most about once an hour under the `news` lease (a failure waits 15 minutes and keeps the last good copy) and stored with `getState`/`setState` under `news:calendar`, `news:headlines`, `news:tried`, `news:reactions` and `news:results`, so it needs no table. Events, results and reactions are kept for 62 days. A news failure must never stop a scan or a signal. If the pause is on and there is no current calendar, signals continue, and the scan message and the News page say the pause is not working. The demo feed never gets news, because its clock is simulated. Which currencies move a pair is `newsCurrencies` in `lib/engine/pips.ts` (gold uses USD). News settings are not part of a setup, so presets and Restore defaults leave them alone.
- **Actual results** (`lib/engine/newsResults.ts`): the feed has none, so they are worked out from official figures. Show a result only for the exact period the event is about, never the older number, and leave it blank when there is no source (ISM, PMIs, sentiment and most non-US events have none). Lookups run after a page load and in the 15-minute runs, one series at a time with a second between them (FRED asks for that), and stop after 5 days. Several FRED series with different frequencies in one request come back as a zip, so ask for one each. To add one, add it to `SOURCES` and check it against figures as first published (`alfred.stlouisfed.org/graph/alfredgraph.csv?...&vintage_date=`), because today's history is revised.
- **Planned dates** (`lib/engine/newsDates.ts`): the feed covers one week, so later red days come from the official yearly schedules, typed in by hand. **Update it every December** for the next year (now: 2027 only). They are shown and used for warnings, but the pause only uses the feed.
- **News limits:** the calendar feed covers the current week only and has no actual results. Keep the credit and link to Forex Factory, keep the page behind the login when hosted, and read their terms before opening the app to more people.
- Add or update tests in `tests/` when you change logic in `lib/engine/`.
- **Changing the timeframe with trades open:** a signal keeps its own timeframe. `afterTrigger` keeps it away from candles inside its trigger candle, its time limit counts its own candles (four 1h bars are one 4h candle), and the hourly scan goes on from the last candle it processed on any timeframe (`scannedUntil`).
- **Strategies** (`lib/engine/strategies/`): only `liquidity-sweep` (schema defaults: the 5 original pools, `reclaimBars: 2`, `useTrendFilter: false`, `useStructureBreak: false`, `useFibLimit: true` pending limit with `limitExpiryBars: 6` — unfilled limits cancel at expiry or TP1 without force-closing filled trades via `close_at_valid_until: false`). With `useStructureBreak`, a sweep only counts once a candle closes beyond the nearest swing on the other side (`breakSwing: 2`) within `breakBars: 12`, with a candle body of at least `minDisplacementAtr: 1`, and before price passes the sweep extreme; the 50% limit is then measured from the sweep extreme to the end of the move instead of on the last candle. It stays off by default so saved settings keep their rules. With `useConfirm15m` (30min and 1h charts), a touch of the 50% level does not fill the order: `lib/engine/confirm.ts` waits for a 15-minute candle that trades at the level and closes back in the trade's direction, enters at its close, and measures both targets again. It cancels at the stop, at TP1 or at expiry. 15-minute candles track the trade until the next chart candle opens (`ltf_until`). `useSessions` adds the last finished London and New York session's high and low. Both are off by default. `intraday-sweep` (`1h`, 4h trend filter, session levels, structure break, 15-minute confirmation at 50% for 12 bars, `0.1` ATR buffer, `2/3R`) is the setup on `/setups`. `ema-rsi`, `sr` and `smc` were removed because their setups did not make money; their ids stay in `SignalSchema` and `labels.ts` so past signals still show in History, and settings saved with them fall back to `liquidity-sweep`. `ParamField.visibleWhenAny` hides dependent strategy fields in Settings until their toggle is enabled.
- **Settings UI** (`components/SettingsForm.tsx`, `components/InfoTip.tsx`): removes the strategy radio picker (strategies are chosen on `/setups`, and Settings displays and edits only the active setup's strategy parameters) and the redundant `minRR` field (syncing `risk.minRR = risk.rr1` when `rr1` changes, while keeping `minRR` in the schema for compatibility). Includes a **Restore defaults** button that resets the active setup's fields (`timeframe`, `sessions`, `blockWeekend`, `risk`, and strategy params, keeping pairs/data/credits/AI) back to the matching preset and stays disabled when no setup field differs from that preset. Every option has an accessible hover/focus/tap `?` tooltip (`InfoTip`) explaining what it does and what changing it affects. In hosted mode (`meta.hosted`), it hides the `dataSource` dropdown (forced to `twelvedata` on save), hides `demoBarSeconds`, shows `aiProvider` only when both AI keys are set, and uses hourly-scan wording instead of engine-restart wording.
- UI changes must work at 320px wide and on desktop, keep a visible keyboard focus, and give icon-only buttons an accessible name.
- Do not show a BUY or SELL with colour alone: keep the text or icon too (`components/DirectionMark.tsx`).

**UI look** (tokens in the `@theme` block of `app/globals.css`; use them, not raw hex values)
- "Focus" style: calm zinc dark. `ink` page background, `panel` cards on it, `raised` tiles inside cards, `rule` borders, `text`, `body` and `muted` for text.
- Colour carries meaning only: `long` (mint) for buy, `short` (rose) for sell, `entry` (amber) for entry levels, `impact` (red) for high-impact news. `PriceChart.tsx` mirrors these as raw values for the canvas; change both together.
- Inter for text (700/800 for headings), JetBrains Mono for prices and numbers. Rounded: `radius-sm` 6px and `radius-md` 8px for controls, `rounded-lg` (12px) for tiles and list rows, `rounded-xl` (16px) for cards, `rounded-full` for pills, the nav and toggles.
- Shared class strings for page titles, cards, tiles, fields, buttons and the floating action bar live in `lib/client/ui.ts`. History, Setups, Settings and Login use them; reuse them on new pages so every page looks the same.
- Dashboard layout: status pills, a row of pair chips (`Watchlist`), then the chart card beside the selected pair's signal shown large (`SignalCard`), then cards for the signal list (`SignalList`) and the track record. Picking a chip or row changes the chart and the large card.
- While data loads, show a skeleton shaped like the content (`components/Skeleton.tsx`, `components/LoadingSkeletons.tsx`), not a spinner.
- Shared wording for codes (strategy names, statuses, sessions) lives in `lib/client/labels.ts`. Reuse it so every page says the same thing.

## Troubleshooting

- **"fetch failed" or `UNABLE_TO_VERIFY_LEAF_SIGNATURE` on Twelve Data or AI calls:** the network re-signs HTTPS traffic with a company certificate. `instrumentation.ts` loads the operating system's certificates through `lib/server/system-ca.ts` (not on Vercel). It needs Node 24, so check the Node version first.
- **No signals:** check the sessions, the weekend rule and the minimum R:R in Settings. Signals only appear inside the chosen sessions.
- **Twelve Data limit reached:** the credit budget is set in Settings (`creditsPerMinute`, `creditsPerDay`). Each hourly scan costs about 1 credit per pair, plus 1 every 15 minutes for each pair with a signal waiting for confirmation, plus 1 per pair after a high-impact release to measure the reaction (at most 4 per run).
- **News is missing or out of date:** the News page shows the reason. The new week is usually published on Sunday. Behind a company network, see the certificate note above.

**Next.js 16 note:** this is not the Next.js in your training data. Check `node_modules/next/dist/docs/` before writing Next.js code (see the managed block below).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
