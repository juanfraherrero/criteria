import { estimateClaudeCost, estimateCost } from './pricing.js';

// Provider measurements only. Snapshot events are cumulative, and content
// blocks can repeat the same usage. A missing reading is never a measured zero.
export interface Reading {
  tokens: number | null;
  costUsd: number | null;
  synthetic: boolean;
}

const object = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
const valid = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;
const integer = (v: unknown): v is number =>
  valid(v) && Number.isSafeInteger(v);
const count = (v: unknown) => (integer(v) ? v : 0);

export class SessionUsage {
  private readonly messages = new Set<string>();
  private responses = 0;
  private snapshot: number | null = null;
  private cost: number | null = null;
  private synthetic = false;
  private model: string | null = null;
  private readonly codex = { input: 0, cached: 0, output: 0 };
  // Each token_usage_record is priced with the model of the latest preceding
  // turn_context, so a session that switches models is costed per model.
  private codexCost = 0;
  private codexUnpriced = false;
  private claudeCost = 0;
  private claudeTokens = 0;
  private claudeUnpriced = false;
  readonly parts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

  record(source: string, type: string, data: unknown) {
    const line = object(data);
    if (line.synthetic === true) this.synthetic = true;
    if (source === 'claude.transcript' && type === 'cost-state') {
      if (valid(line.totalCostUSD))
        this.cost = Math.max(this.cost ?? 0, line.totalCostUSD);
      return;
    }
    if (source === 'codex.usage' && type === 'cost-state') {
      const micros = line.nativeUsageUsdMicros;
      if (integer(micros))
        this.cost = Math.max(this.cost ?? 0, micros / 1_000_000);
      return;
    }
    if (source === 'claude.transcript' && type === 'assistant') {
      const msg = object(line.message),
        u = object(msg.usage);
      if (
        typeof msg.id !== 'string' ||
        !msg.id ||
        this.messages.has(msg.id) ||
        !integer(u.input_tokens) ||
        !integer(u.output_tokens)
      )
        return;
      this.messages.add(msg.id);
      const input = count(u.input_tokens),
        output = count(u.output_tokens);
      const read = count(u.cache_read_input_tokens),
        write = count(u.cache_creation_input_tokens);
      this.parts.input += input;
      this.parts.output += output;
      this.parts.cacheRead += read;
      this.parts.cacheWrite += write;
      this.responses += input + output + read + write;
      const cost = estimateClaudeCost(
        typeof msg.model === 'string' ? msg.model : null,
        {
          input,
          cacheWrite: write,
          cacheRead: read,
          output,
        },
      );
      this.claudeTokens += input + output + read + write;
      if (cost === null) this.claudeUnpriced = true;
      else this.claudeCost += cost;
    }
    if (source !== 'codex.rollout') return;
    const payload = object(line.payload);
    if (type === 'token_usage_record' || type === 'turn_context') {
      const m = payload.model;
      if (typeof m === 'string' && m) this.model = m;
    }
    if (type === 'event_msg' && payload.type === 'token_count') {
      const total = object(object(payload.info).total_token_usage).total_tokens;
      if (integer(total)) this.snapshot = Math.max(this.snapshot ?? 0, total);
    }
    if (type !== 'token_usage_record') return;
    const id = payload.response_id,
      u = object(payload.usage);
    if (
      typeof id !== 'string' ||
      !id ||
      this.messages.has(id) ||
      !integer(u.total_tokens)
    )
      return;
    this.messages.add(id);
    // Codex includes cached input and reasoning output in the reported total.
    this.responses += u.total_tokens;
    this.parts.input += count(u.input_tokens);
    this.parts.output += count(u.output_tokens);
    this.parts.cacheRead += count(u.cached_input_tokens);
    this.parts.cacheWrite += count(u.cache_write_input_tokens);
    this.codex.input += count(u.input_tokens);
    this.codex.cached += count(u.cached_input_tokens);
    this.codex.output += count(u.output_tokens);
    const cost = estimateCost(this.model, {
      input: count(u.input_tokens),
      cached: count(u.cached_input_tokens),
      output: count(u.output_tokens),
    });
    if (cost === null) this.codexUnpriced = true;
    else this.codexCost += cost;
  }

  // The insight pipeline can estimate a cost from rollout tokens when the
  // app server has no native dollar total. Keep it out of provider readings.
  // From tokens and list prices, when the session reported no total: Codex
  // rollouts, or Claude messages (a subagent's part has no cost-state line
  // of its own). One unpriced model makes the whole estimate unknown.
  estimatedCost(): number | null {
    if (this.synthetic) return null;
    const codex = this.codex.input + this.codex.output > 0;
    const claude = this.claudeTokens > 0;
    if (!codex && !claude) return null;
    if ((codex && this.codexUnpriced) || (claude && this.claudeUnpriced))
      return null;
    return Math.round((this.codexCost + this.claudeCost) * 1e8) / 1e8;
  }

  reading(): Reading {
    const tokens =
      this.messages.size || this.snapshot !== null
        ? Math.max(this.responses, this.snapshot ?? 0)
        : null;
    return {
      tokens: this.synthetic ? null : tokens,
      // Synthetic sessions keep their cost so sample data can be measured.
      costUsd: this.cost,
      synthetic: this.synthetic,
    };
  }
}

export function usageTotals(values: Reading[]) {
  function total(key: 'tokens' | 'costUsd') {
    if (!values.length) return null;
    let sum = 0;
    for (const row of values) {
      const value = row[key];
      if (value === null) return null;
      sum += value;
    }
    return key === 'costUsd' ? Math.round(sum * 100000000) / 100000000 : sum;
  }
  return { tokens: total('tokens'), costUsd: total('costUsd') };
}
