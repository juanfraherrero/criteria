// What Codex tokens cost, as an ESTIMATE. Codex reports tokens, never dollars,
// so a Codex attempt's cost is tokens x these list prices (standard tier, USD
// per million tokens). Not a bill: batch/priority tiers, long-context
// surcharges and discounts are ignored. A model not in the table has no
// estimate (null), never a guess.
//
// Sources:
//  - "page": https://developers.openai.com/api/docs/pricing (fetched 2026-12-13)
//  - "ref": OpenAI's published list prices for models the page no longer
//    lists (older generations); same family and price as their successor line.
//  - "gpt6": https://developers.openai.com/api/docs/pricing (fetched
//    2026-12-13), the GPT-6 rows (short-context rates, <= 272K input tokens).
//    The page lists no gpt-6.1-astra, gpt-6.3-sol, gpt-6.2-terra, gpt-6-terra
//    or gpt-6.x-luna: those stay unknown (null) until it does.
// Update the table when OpenAI changes prices or Codex adds a model.

export interface Price {
  input: number; // uncached input, USD per 1M tokens
  cachedInput: number; // cached input
  output: number; // output, reasoning included
}

const p = (input: number, cachedInput: number, output: number): Price => ({
  input,
  cachedInput,
  output,
});

export const PRICES: Record<string, Price> = {
  'gpt-6.3-astra': p(8, 0.4, 40), // gpt6
  'gpt-6.2-astra': p(8, 0.4, 40), // gpt6
  'gpt-6-astra': p(10, 1, 50), // gpt6
  'gpt-6.2-sol': p(2, 0.1, 10), // gpt6
  'gpt-6.1-sol': p(2, 0.1, 10), // gpt6
  'gpt-6-sol': p(2, 0.2, 10), // gpt6
  'gpt-6.1-terra': p(1, 0.05, 5), // gpt6
  'gpt-6-luna': p(0.1, 0.01, 0.5), // gpt6
  'gpt-5.5': p(5, 0.5, 30), // page
  'gpt-5.4': p(2.5, 0.25, 15), // page
  'gpt-5.4-mini': p(0.75, 0.075, 4.5), // page
  'gpt-5.4-nano': p(0.2, 0.02, 1.25), // page
  'gpt-5.3-codex': p(1.75, 0.175, 14), // page
  'gpt-5.2': p(1.75, 0.175, 14), // page
  'gpt-5.2-codex': p(1.75, 0.175, 14), // ref
  'gpt-5.1': p(1.25, 0.125, 10), // page
  'gpt-5.1-codex': p(1.25, 0.125, 10), // ref
  'gpt-5.1-codex-max': p(1.25, 0.125, 10), // ref
  'gpt-5.1-codex-mini': p(0.25, 0.025, 2), // ref
  'gpt-5': p(1.25, 0.125, 10), // ref
  'gpt-5-codex': p(1.25, 0.125, 10), // ref
  'gpt-5-mini': p(0.25, 0.025, 2), // ref
  'gpt-5-nano': p(0.05, 0.005, 0.4), // ref
  'codex-mini-latest': p(1.5, 0.375, 6), // ref
  'gpt-4.1': p(2, 0.5, 8), // page
  o3: p(2, 0.5, 8), // ref
  'o4-mini': p(1.1, 0.275, 4.4), // ref
};

// `gpt-5.1-codex-2025-11-13` and `openai/gpt-5.1-codex` find `gpt-5.1-codex`:
// the longest listed id that the model id equals or extends with `-<suffix>`.
export function priceFor(model: string | null | undefined): Price | null {
  if (!model) return null;
  const id = model.toLowerCase().split('/').pop() ?? '';
  let best: string | null = null;
  for (const key of Object.keys(PRICES))
    if (
      (id === key || id.startsWith(key + '-')) &&
      (!best || key.length > best.length)
    )
      best = key;
  return best ? PRICES[best] : null;
}

export interface CodexTokens {
  input: number; // includes the cached part (OpenAI counts it inside input)
  cached: number;
  output: number;
}

// USD, rounded to 8 decimals; null for an unknown model.
export function estimateCost(
  model: string | null | undefined,
  t: CodexTokens,
): number | null {
  const price = priceFor(model);
  if (!price) return null;
  const cached = Math.min(t.cached, t.input);
  const usd =
    ((t.input - cached) * price.input +
      cached * price.cachedInput +
      t.output * price.output) /
    1_000_000;
  return Math.round(usd * 1e8) / 1e8;
}
