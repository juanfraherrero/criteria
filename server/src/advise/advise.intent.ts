import { z } from 'zod';
import { ATTEMPT_MODEL, type Llm } from '../analysis/llm.js';

// The live path's Haiku call: the prompt as a one-sentence task intent, the
// way the offline stages describe attempts, so both embed alike.
export const INTENT_TIMEOUT_MS = 2500;

export const intentSchema = z.object({
  isTask: z
    .boolean()
    .describe(
      'true when the prompt asks for work on code (a feature, fix, refactor, test, investigation); false for chit-chat, questions about the tool, or a bare reply',
    ),
  intent: z
    .string()
    .describe('one sentence saying what the developer wants done, no filler'),
});

const SYSTEM =
  'You read the first message a developer sends to a coding agent. Say whether it is a task for the agent and, if so, state the task as one plain sentence, naming the thing to change and what to do to it. Do not answer it.';

export interface LiveIntent {
  text: string; // what gets embedded
  isTask: boolean;
  source: 'haiku' | 'prompt'; // prompt = the fallback: the raw prompt
}

const RAW_LIMIT = 2000;

// Falls back to the raw prompt when there is no Llm, it fails or it is too
// slow: advice that is rough beats no advice.
export async function liveIntent(
  llm: Llm | null,
  prompt: string,
  timeoutMs = INTENT_TIMEOUT_MS,
): Promise<LiveIntent> {
  const raw: LiveIntent = {
    text: prompt.slice(0, RAW_LIMIT),
    isTask: true,
    source: 'prompt',
  };
  if (!llm) return raw;
  let timer: NodeJS.Timeout | undefined;
  try {
    const { output } = await Promise.race([
      llm.structured(
        ATTEMPT_MODEL,
        SYSTEM,
        prompt.slice(0, RAW_LIMIT * 2),
        intentSchema,
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`intent timed out after ${timeoutMs} ms`)),
          timeoutMs,
        );
      }),
    ]);
    const text = output.intent.trim();
    if (!output.isTask) return { text, isTask: false, source: 'haiku' };
    return text ? { text, isTask: true, source: 'haiku' } : raw;
  } catch {
    return raw;
  } finally {
    clearTimeout(timer);
  }
}
