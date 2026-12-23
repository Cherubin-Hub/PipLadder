/**
 * Per-instrument config. Never sniff pair strings inside strategies — use this table.
 * typicalSpreadPips is an estimate used by the spread guard (Twelve Data's free
 * forex quotes don't include bid/ask).
 */
export interface Instrument {
  symbol: string;
  pipSize: number;
  decimals: number;
  typicalSpreadPips: number;
  /** Currencies whose economic news moves this instrument. Gold is priced in dollars, so US news. */
  newsCurrencies: string[];
}

const TABLE: Record<string, Instrument> = {
  "EUR/USD": { symbol: "EUR/USD", pipSize: 0.0001, decimals: 5, typicalSpreadPips: 0.8, newsCurrencies: ["EUR", "USD"] },
  "GBP/USD": { symbol: "GBP/USD", pipSize: 0.0001, decimals: 5, typicalSpreadPips: 1.0, newsCurrencies: ["GBP", "USD"] },
  "AUD/USD": { symbol: "AUD/USD", pipSize: 0.0001, decimals: 5, typicalSpreadPips: 1.0, newsCurrencies: ["AUD", "USD"] },
  "NZD/USD": { symbol: "NZD/USD", pipSize: 0.0001, decimals: 5, typicalSpreadPips: 1.4, newsCurrencies: ["NZD", "USD"] },
  "USD/CAD": { symbol: "USD/CAD", pipSize: 0.0001, decimals: 5, typicalSpreadPips: 1.4, newsCurrencies: ["USD", "CAD"] },
  "USD/CHF": { symbol: "USD/CHF", pipSize: 0.0001, decimals: 5, typicalSpreadPips: 1.4, newsCurrencies: ["USD", "CHF"] },
  "EUR/GBP": { symbol: "EUR/GBP", pipSize: 0.0001, decimals: 5, typicalSpreadPips: 1.2, newsCurrencies: ["EUR", "GBP"] },
  "USD/JPY": { symbol: "USD/JPY", pipSize: 0.01, decimals: 3, typicalSpreadPips: 1.0, newsCurrencies: ["USD", "JPY"] },
  "EUR/JPY": { symbol: "EUR/JPY", pipSize: 0.01, decimals: 3, typicalSpreadPips: 1.5, newsCurrencies: ["EUR", "JPY"] },
  "GBP/JPY": { symbol: "GBP/JPY", pipSize: 0.01, decimals: 3, typicalSpreadPips: 2.0, newsCurrencies: ["GBP", "JPY"] },
  "XAU/USD": { symbol: "XAU/USD", pipSize: 0.1, decimals: 2, typicalSpreadPips: 3.0, newsCurrencies: ["USD"] },
};

export const SUPPORTED_PAIRS = Object.keys(TABLE);

export function instrument(symbol: string): Instrument {
  const hit = TABLE[symbol];
  if (hit) return hit;
  // Unknown symbol: derive conservatively so the app still works, but flag it.
  const jpy = symbol.endsWith("/JPY");
  return {
    symbol,
    pipSize: jpy ? 0.01 : 0.0001,
    decimals: jpy ? 3 : 5,
    typicalSpreadPips: 2,
    newsCurrencies: symbol.split("/"),
  };
}

export function toPips(symbol: string, priceDiff: number): number {
  return priceDiff / instrument(symbol).pipSize;
}

export function roundPrice(symbol: string, price: number): number {
  const f = 10 ** instrument(symbol).decimals;
  return Math.round(price * f) / f;
}

export function formatPrice(symbol: string, price: number): string {
  return price.toFixed(instrument(symbol).decimals);
}
