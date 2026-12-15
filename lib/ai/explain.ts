import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { ApiError, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { formatPrice } from "../engine/pips";
import type { Settings, Signal } from "../engine/schema";

const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const TIMEOUT_MS = 8_000;
/**
 * On the free tier a real explanation took 30-50 s in testing (a 15 s limit gave 504
 * DEADLINE_EXCEEDED). Explanations run in the background and replace the rule-based text
 * when they arrive, so a long limit costs nothing.
 */
const GEMINI_TIMEOUT_MS = 60_000;

export type Provider = "claude" | "gemini";

const SYSTEM = `You explain forex trade signals that a deterministic rules engine has already computed.
Rules:
- Never invent, change, round or recalculate any price, level or ratio. Quote numbers exactly as given, or not at all.
- Write 1 to 3 plain sentences, at most 60 words, explaining why this setup qualified under its strategy, using only the facts provided.
- Mention the main risk to the idea (what would invalidate it) in a few words.
- No advice, no hype, no guarantees, no emojis.`;

/** Deterministic fallback — always available, never blocks. */
export function templateReason(s: Pick<Signal, "pair" | "direction" | "rr_ratio" | "session" | "stop_loss">, notes: string[]): string {
  const facts = notes.slice(0, 3).join("; ");
  const side = s.direction === "BUY" ? "Buy" : "Sell";
  const invalid = s.direction === "BUY" ? "below" : "above";
  return `${facts}. ${side} ${s.pair} during the ${s.session.replaceAll("-", " ")} session, ${s.rr_ratio}R to TP1; the idea is invalid ${invalid} ${formatPrice(s.pair, s.stop_loss)}.`;
}

const hasKey = (name: string) => !!process.env[name]?.trim();
export const keyStatus = () => ({ anthropic: hasKey("ANTHROPIC_API_KEY"), gemini: hasKey("GEMINI_API_KEY") });

/**
 * "auto" prefers Claude when an Anthropic key is set, then Gemini when a Gemini key is set,
 * then Claude (which may still work through an `ant auth login` sign-in).
 */
export function resolveProvider(choice: Settings["aiProvider"]): Provider {
  if (choice !== "auto") return choice;
  const k = keyStatus();
  if (k.anthropic) return "claude";
  if (k.gemini) return "gemini";
  return "claude";
}

const state: Record<Provider, { disabledUntil: number; lastError: string | null }> = {
  claude: { disabledUntil: 0, lastError: null },
  gemini: { disabledUntil: 0, lastError: null },
};

export const explainStatus = (choice: Settings["aiProvider"]) => {
  const provider = resolveProvider(choice);
  return { provider, model: provider === "claude" ? CLAUDE_MODEL : GEMINI_MODEL, lastError: state[provider].lastError };
};

function factsFor(s: Signal, notes: string[]) {
  return {
    pair: s.pair,
    timeframe: s.timeframe,
    strategy: s.strategy,
    setup: s.setup,
    direction: s.direction,
    entry: formatPrice(s.pair, s.entry),
    stop_loss: formatPrice(s.pair, s.stop_loss),
    take_profit_1: formatPrice(s.pair, s.take_profit_1),
    take_profit_2: formatPrice(s.pair, s.take_profit_2),
    rr_ratio: s.rr_ratio,
    session: s.session,
    engine_notes: notes,
    indicators: Object.fromEntries(Object.entries(s.indicators).map(([k, v]) => [k, Number(v.toPrecision(6))])),
  };
}

async function askClaude(prompt: string): Promise<string | null> {
  const client = new Anthropic({ maxRetries: 0, timeout: TIMEOUT_MS });
  const res = await client.beta.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 1024,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system: SYSTEM,
    messages: [{ role: "user", content: prompt }],
  });
  if (res.stop_reason === "refusal") return null;
  return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ");
}

/** Gemini statuses worth another try: rate limit, server error, overloaded, deadline. */
const GEMINI_RETRYABLE = new Set([429, 500, 503, 504]);
const GEMINI_RETRY_DELAYS_MS = [5_000, 15_000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function askGemini(prompt: string): Promise<string | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await askGeminiOnce(prompt);
    } catch (e) {
      const delay = GEMINI_RETRY_DELAYS_MS[attempt];
      if (!(e instanceof ApiError && GEMINI_RETRYABLE.has(e.status)) || delay === undefined) throw e;
      await sleep(delay);
    }
  }
}

async function askGeminiOnce(prompt: string): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
  const ai = new GoogleGenAI({ apiKey });
  const res = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: {
      systemInstruction: SYSTEM,
      // LOW skips most thinking: faster and cheaper, same quality for a 3-sentence summary.
      // (MINIMAL returns 400 on gemini-3.8-flash.)
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      // Generous cap in case the model still thinks before answering.
      maxOutputTokens: 2048,
      httpOptions: { timeout: GEMINI_TIMEOUT_MS },
    },
  });
  return res.text ?? null;
}

function isAuthError(provider: Provider, e: unknown, msg: string): boolean {
  if (provider === "claude" && e instanceof Anthropic.AuthenticationError) return true;
  if (provider === "gemini" && e instanceof ApiError && (e.status === 401 || e.status === 403)) return true;
  return /credential|api key|apiKey|API_KEY|auth|permission/i.test(msg);
}

/**
 * Ask the chosen AI provider for the confidence_reason text. Returns null on any
 * failure/timeout so the caller keeps the template reason. Prices are never touched.
 */
export async function explain(
  s: Signal,
  notes: string[],
  choice: Settings["aiProvider"],
): Promise<{ text: string; source: Provider } | null> {
  const provider = resolveProvider(choice);
  const st = state[provider];
  if (Date.now() < st.disabledUntil) return null;
  try {
    const prompt = `Explain this signal:\n${JSON.stringify(factsFor(s, notes), null, 2)}`;
    const raw = provider === "claude" ? await askClaude(prompt) : await askGemini(prompt);
    const text = raw?.trim();
    st.lastError = null;
    return text ? { text: text.slice(0, 600), source: provider } : null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    st.lastError = msg;
    // Missing/invalid credentials: stop trying for 10 minutes instead of failing every signal.
    if (isAuthError(provider, e, msg)) st.disabledUntil = Date.now() + 10 * 60_000;
    return null;
  }
}

/** Forget back-off state, e.g. after settings change. */
export function resetExplainState() {
  for (const st of Object.values(state)) {
    st.disabledUntil = 0;
    st.lastError = null;
  }
}
