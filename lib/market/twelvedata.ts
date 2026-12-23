import { CONFIRM_SECONDS, CONFIRM_TF } from "../engine/confirm";
import { TF_SECONDS, type Candle, type Timeframe } from "../engine/types";
import type { Feed, FeedHandlers } from "./feed";

const BASE = "https://api.twelvedata.com";

interface TdValue {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
}
interface TdSeries {
  status?: string;
  code?: number;
  message?: string;
  values?: TdValue[];
}

/** Token bucket so we never exceed the plan's credits/minute. 1 symbol = 1 credit. */
/**
 * Credits spent in the last minute, shared by every feed instance (and kept across HMR),
 * so an engine restart — which reloads history for every pair — can't forget what the
 * previous feed just spent and overrun the per-minute cap.
 */
const g = globalThis as unknown as { __tdCreditLog?: number[] };
const creditLog = () => (g.__tdCreditLog ??= []);

class CreditLimiter {
  constructor(private perMinute: number) {}
  async take(n: number) {
    for (;;) {
      const now = Date.now();
      const log = creditLog();
      while (log.length && now - log[0] >= 60_000) log.shift();
      if (log.length + n <= this.perMinute) {
        for (let i = 0; i < n; i++) log.push(now);
        return;
      }
      const wait = 60_000 - (now - log[0]) + 50;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

const parseTime = (s: string) => Math.floor(Date.parse(s.replace(" ", "T") + (s.length <= 10 ? "T00:00:00Z" : "Z")) / 1000);
const toCandle = (v: TdValue): Candle => ({
  time: parseTime(v.datetime),
  open: +v.open,
  high: +v.high,
  low: +v.low,
  close: +v.close,
});

export interface TdBudget {
  creditsPerMinute: number;
  creditsPerDay: number;
}

const CERT_ERRORS = new Set(["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_UNTRUSTED"]);

/** fetch, with network failures turned into a message that names the actual cause. */
async function reach(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    if (code && CERT_ERRORS.has(code)) {
      throw new Error(`Can't reach Twelve Data: the HTTPS certificate isn't trusted (${code}). A proxy or security software may be inspecting traffic; restart the server so it loads the system certificates.`);
    }
    throw new Error(`Can't reach Twelve Data${code ? ` (${code})` : ""}: ${(e as Error).message}`);
  }
}

/**
 * Twelve Data REST feed (server-side only; the key never reaches the browser).
 * - History: /time_series (timezone=UTC, order=asc).
 * - Bar closes: a small /time_series fetch for every watched pair just after each boundary.
 * - Live ticks: /price polling for all pairs, at an interval derived from the daily budget.
 * Free tier ≈ 8 credits/min and 800/day, so ticks are sparse on the free plan.
 */
export class TwelveDataFeed implements Feed {
  readonly kind = "twelvedata" as const;
  private limiter: CreditLimiter;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private stopped = false;

  constructor(private apiKey: string, private budget: TdBudget) {
    this.limiter = new CreditLimiter(budget.creditsPerMinute);
  }

  now() {
    return Math.floor(Date.now() / 1000);
  }

  private headers() {
    // Key goes in the Authorization header, never in a URL that could end up in logs.
    return { Authorization: `apikey ${this.apiKey}`, "Content-Type": "application/json" };
  }

  private async get<T>(path: string, params: Record<string, string>, credits: number): Promise<T> {
    await this.limiter.take(credits);
    const qs = new URLSearchParams(params);
    const res = await reach(`${BASE}${path}?${qs}`, { cache: "no-store", headers: this.headers() });
    if (!res.ok) throw new Error(`Twelve Data HTTP ${res.status}`);
    const json = (await res.json()) as T & { status?: string; code?: number; message?: string };
    if (json && json.status === "error") throw new Error(`Twelve Data ${json.code ?? ""}: ${json.message ?? "error"}`);
    return json;
  }

  /**
   * POST /batch: several sub-requests in one HTTP call. Credits are still charged per
   * sub-request symbol. Returns each sub-response keyed by request id (null if it failed).
   */
  private async batch<T>(reqs: Record<string, string>, credits: number): Promise<Record<string, T | null>> {
    await this.limiter.take(credits);
    const body = Object.fromEntries(Object.entries(reqs).map(([id, url]) => [id, { url }]));
    const res = await reach(`${BASE}/batch`, { method: "POST", cache: "no-store", headers: this.headers(), body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Twelve Data HTTP ${res.status}`);
    const json = (await res.json()) as {
      status?: string;
      message?: string;
      data?: Record<string, { status?: string; response?: T & { status?: string; message?: string } }>;
    };
    if (json.status === "error") throw new Error(`Twelve Data: ${json.message ?? "batch error"}`);
    const out: Record<string, T | null> = {};
    for (const id of Object.keys(reqs)) {
      const item = json.data?.[id];
      out[id] = item?.status === "success" && item.response?.status !== "error" ? (item.response as T) : null;
    }
    return out;
  }

  async history(pair: string, tf: Timeframe, count: number) {
    const json = await this.get<TdSeries>(
      "/time_series",
      { symbol: pair, interval: tf, outputsize: String(Math.min(count + 1, 5000)), timezone: "UTC", order: "asc" },
      1,
    );
    const candles = (json.values ?? []).map(toCandle).filter((c) => Number.isFinite(c.close));
    const tfSec = TF_SECONDS[tf];
    const last = candles[candles.length - 1];
    const forming = last && last.time + tfSec > this.now() ? candles.pop()! : null;
    return { closed: candles, forming };
  }

  /** 1 credit, however far back it goes. */
  async confirmBars(pair: string, since: number): Promise<Candle[]> {
    const count = Math.max(2, Math.ceil((this.now() - since) / CONFIRM_SECONDS) + 1);
    const { closed } = await this.history(pair, CONFIRM_TF, count);
    return closed.filter((c) => c.time >= since);
  }

  /** Seconds between /price polls that keeps us inside the daily budget. */
  static pollInterval(pairs: number, tf: Timeframe, b: TdBudget): number | null {
    const closesPerDay = (pairs * 86400) / TF_SECONDS[tf];
    const left = b.creditsPerDay * 0.9 - closesPerDay - pairs * 2;
    if (left <= 0) return null;
    const byDay = (86400 * pairs) / left;
    const byMinute = (60 * pairs) / Math.max(1, b.creditsPerMinute - pairs); // leave room for closes
    return Math.max(10, Math.ceil(Math.max(byDay, byMinute)));
  }

  start(pairs: string[], tf: Timeframe, h: FeedHandlers) {
    this.stopped = false;
    const tfSec = TF_SECONDS[tf];
    const closesPerDay = (pairs.length * 86400) / tfSec;
    if (closesPerDay > this.budget.creditsPerDay * 0.9) {
      h.status("warn", `Bar-close fetches need ~${Math.round(closesPerDay)} credits/day, above your ${this.budget.creditsPerDay}/day budget. Use a higher timeframe or fewer pairs.`);
    }

    // ---- bar closes
    const scheduleClose = () => {
      if (this.stopped) return;
      const now = this.now();
      const next = Math.floor(now / tfSec) * tfSec + tfSec;
      const t = setTimeout(async () => {
        await this.fetchCloses(pairs, tf, next - tfSec, h);
        scheduleClose();
      }, (next - now + 3) * 1000);
      this.timers.push(t);
    };
    scheduleClose();

    // ---- live price polling
    const poll = TwelveDataFeed.pollInterval(pairs.length, tf, this.budget);
    if (poll === null) {
      h.status("warn", "Daily credit budget only covers bar closes, so there are no live ticks between closes.");
    } else {
      h.status("ok", `Twelve Data: prices every ${poll}s, bar data at each ${tf} close (${this.budget.creditsPerDay}/day budget)`);
      const loop = async () => {
        if (this.stopped) return;
        try {
          const reqs = Object.fromEntries(pairs.map((p, i) => [`p${i}`, `/price?${new URLSearchParams({ symbol: p })}`]));
          const out = await this.batch<{ price?: string }>(reqs, pairs.length);
          const t = this.now();
          pairs.forEach((p, i) => {
            const price = out[`p${i}`]?.price;
            if (price) h.tick(p, +price, t);
          });
        } catch (e) {
          h.status("error", (e as Error).message);
        }
        this.timers.push(setTimeout(loop, poll * 1000));
      };
      void loop();
    }
  }

  private async fetchCloses(pairs: string[], tf: Timeframe, barTime: number, h: FeedHandlers, attempt = 0) {
    const missing: string[] = [];
    try {
      const reqs = Object.fromEntries(
        pairs.map((p, i) => [
          `c${i}`,
          `/time_series?${new URLSearchParams({ symbol: p, interval: tf, outputsize: "3", timezone: "UTC", order: "asc" })}`,
        ]),
      );
      const out = await this.batch<TdSeries>(reqs, pairs.length);
      pairs.forEach((pair, i) => {
        const bar = (out[`c${i}`]?.values ?? []).map(toCandle).find((c) => c.time === barTime);
        if (bar) h.barClosed(pair, bar);
        else missing.push(pair);
      });
    } catch (e) {
      h.status("error", `Bar close fetch failed: ${(e as Error).message}`);
    }
    // Provider can lag a few seconds (or the market is closed). One retry, then give up.
    if (missing.length && attempt === 0 && !this.stopped) {
      const t = setTimeout(() => void this.fetchCloses(missing, tf, barTime, h, 1), 20_000);
      this.timers.push(t);
    }
  }

  stop() {
    this.stopped = true;
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }
}
