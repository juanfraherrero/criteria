import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';

// The two models of the analysis: a cheap one for each attempt, a stronger
// one for the synthesis per category (docs: plan.md → Modelos y costos).
export const ATTEMPT_MODEL = 'claude-haiku-5-5';
export const SYNTHESIS_MODEL = 'claude-sonnet-5-5';

export interface Usage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

// What the analysis needs from an LLM: a system prompt, a user prompt, and a
// schema the answer must match. Tests replace it with a fake.
export interface Llm {
  structured<T>(
    model: string,
    system: string,
    prompt: string,
    schema: z.ZodType<T>,
  ): Promise<{ output: T; usage: Usage }>;
}

export class LlmError extends Error {}

// No model to call: no API key, and no harness listening (broker.ts).
export class NoModelError extends LlmError {}

export class AnthropicLlm implements Llm {
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey, maxRetries: 3 });
  }

  async structured<T>(
    model: string,
    system: string,
    prompt: string,
    schema: z.ZodType<T>,
  ): Promise<{ output: T; usage: Usage }> {
    const res = await this.client.messages.parse({
      model,
      max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: prompt }],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      output_config: { format: zodOutputFormat(schema as any) },
    });
    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') {
      throw new LlmError(`${model} stopped: ${res.stop_reason}`);
    }
    if (res.parsed_output == null) {
      throw new LlmError(`${model} returned no parsable output`);
    }
    return {
      output: res.parsed_output as T,
      usage: {
        model,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      },
    };
  }
}
