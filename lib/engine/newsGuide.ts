import type { NewsEvent } from "./news";
import { surprise } from "./newsResults";

// Plain-English background for the News page: what each kind of release is, what a surprise in it
// usually does, and how far price moved in our own price history.

export const CURRENCY_NAME: Record<string, string> = {
  USD: "US dollar", EUR: "euro", GBP: "British pound", JPY: "Japanese yen", CHF: "Swiss franc",
  CAD: "Canadian dollar", AUD: "Australian dollar", NZD: "New Zealand dollar", CNY: "Chinese yuan",
};

type Lean = "up" | "down" | null;
/** First match wins, so specific names come before general ones. `lean`: what a higher number than forecast usually does to the currency. */
const KINDS: { match: RegExp; what: string; lean: Lean; effect?: string }[] = [
  { match: /holiday/i, what: "Banks are closed in this country.", lean: null, effect: "Fewer people trade, so price can drift or jump on small orders." },
  { match: /speaks|testifies|hearings?/i, what: "A central banker speaks in public. Traders listen for hints about interest rates.", lean: null, effect: "Hints of higher rates usually lift the currency; hints of cuts usually weaken it. Often nothing new is said." },
  { match: /statement|press conference|minutes|monetary policy (report|summary)|projections|votes/i, what: "The central bank explains its decision and what it expects next.", lean: null, effect: "The tone can matter more than the rate itself, and price can turn around during the press conference." },
  { match: /funds rate|refinancing rate|bank rate|policy rate|cash rate|overnight rate|prime rate/i, what: "The interest rate set by the central bank. It is one of the strongest drivers of a currency.", lean: "up" },
  { match: /unemployment|claims|claimant/i, what: "How many people are out of work or asking for benefits.", lean: "down" },
  { match: /earnings|wage|labor cost|employment cost/i, what: "How fast pay is growing. Faster pay growth can feed inflation and keep interest rates high.", lean: "up" },
  { match: /employment|payroll|job/i, what: "How many jobs were added, or are on offer. Strong hiring points to a strong economy.", lean: "up" },
  { match: /\b(cpi|pce|ppi|rpi|hicp)\b|inflation|price index/i, what: "How fast prices are rising. Higher inflation makes higher interest rates more likely.", lean: "up" },
  { match: /\bgdp\b/i, what: "The size of the whole economy and how fast it is growing.", lean: "up" },
  { match: /retail sales|consumer spending|personal spending/i, what: "How much shoppers are spending, a large part of the economy.", lean: "up" },
  { match: /pmi|ism|manufacturing index|ifo|zew|tankan|business (climate|confidence)/i, what: "A survey of companies. In PMI surveys, above 50 means growth and below 50 means shrinking.", lean: "up" },
  { match: /sentiment|confidence/i, what: "A survey of how people feel about the economy.", lean: "up" },
  { match: /trade balance|current account/i, what: "What the country earns from abroad compared with what it pays.", lean: "up" },
  { match: /durable goods|industrial production|factory orders|home sales|housing|building permits/i, what: "Activity in one part of the economy, such as factories or housing.", lean: "up" },
];

/** Plain names for the releases people ask about most. Others keep the calendar's name. */
const PLAIN: Record<string, string> = {
  "Non-Farm Employment Change": "Jobs report (NFP)",
  "ADP Non-Farm Employment Change": "Private jobs (ADP)",
  "JOLTS Job Openings": "Job openings (JOLTS)",
  "CPI m/m": "Inflation (CPI), monthly",
  "CPI y/y": "Inflation (CPI), yearly",
  "Core CPI m/m": "Core inflation (CPI), monthly",
  "Core CPI y/y": "Core inflation (CPI), yearly",
  "PCE Price Index m/m": "Inflation (PCE), monthly",
  "Core PCE Price Index m/m": "Core inflation (PCE), monthly",
  "Federal Funds Rate": "Fed interest rate",
  "FOMC Statement": "Fed statement",
  "FOMC Press Conference": "Fed press conference",
  "FOMC Meeting Minutes": "Fed meeting minutes",
  "Main Refinancing Rate": "ECB interest rate",
  "Official Bank Rate": "Bank of England interest rate",
  "BOJ Policy Rate": "Bank of Japan interest rate",
};
export const plainTitle = (title: string) => PLAIN[title] ?? title;

/** What an event is and what it usually does. "Usually" is the strongest claim here: the reaction can go either way. */
export function explainEvent(e: Pick<NewsEvent, "title" | "currency" | "impact">): { what: string; effect: string } {
  const kind = e.impact === "holiday" ? KINDS[0] : KINDS.find((k) => k.match.test(e.title));
  const name = CURRENCY_NAME[e.currency] ?? e.currency;
  if (!kind) return { what: "A scheduled economic release.", effect: `A result far from the forecast can move the ${name}. In line with the forecast, often little happens.` };
  if (!kind.lean) return { what: kind.what, effect: kind.effect ?? "" };
  const [verb, gold] = kind.lean === "up" ? ["lifts", "weighs on"] : ["weakens", "helps"];
  return {
    what: kind.what,
    effect: `A higher number than forecast usually ${verb} the ${name}${e.currency === "USD" ? ` and ${gold} gold` : ""}; a lower one usually does the opposite. In line with the forecast, often little happens.`,
  };
}

/** One sentence on a published result: how it compares with the forecast, and what that usually means. */
export function explainResult(e: NewsEvent): string | null {
  const s = surprise(e);
  if (!s) return null;
  if (s === "same") return "As forecast, so often little happens.";
  const lean = KINDS.find((k) => k.match.test(e.title))?.lean;
  const text = `${s === "higher" ? "Higher" : "Lower"} than forecast.`;
  if (!lean) return text;
  const up = (s === "higher") === (lean === "up");
  return `${text} That usually ${up ? "lifts" : "weakens"} the ${CURRENCY_NAME[e.currency] ?? e.currency}${e.currency === "USD" ? ` and ${up ? "weighs on" : "helps"} gold` : ""}, but price can go either way.`;
}

/**
 * From `npm run news:study` (cached 15-minute candles and past release dates). Pips from high to low
 * in the first 15 minutes: [after the release, ordinary weekday at the same time], medians.
 */
export const STUDY = {
  period: "Nov 2020 to Apr 2025",
  pairs: ["EUR/USD", "GBP/USD", "USD/JPY", "XAU/USD"],
  releases: [
    { name: "US jobs report", count: 53, pips: [[44, 9], [48, 11], [67, 10], [142, 38]] },
    { name: "US inflation (CPI)", count: 52, pips: [[49, 9], [53, 11], [74, 10], [149, 38]] },
    { name: "Fed decision", count: 35, pips: [[36, 5], [35, 7], [44, 6], [94, 17]] },
  ],
} as const;
