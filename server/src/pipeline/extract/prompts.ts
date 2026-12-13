import { z } from 'zod';
import type { Signal } from './friction.js';

// Schemas and prompts of the two LLM steps of Extract. Pure: the service
// runs them later.

export const frictionCheckSchema = z.object({
  facts: z.array(
    z.object({
      signal: z.number().int().describe('index of the signal in the input'),
      fact: z.string().describe('what was missing, as a fact'),
      source: z.enum(['developer', 'tool']),
      knowableAtStart: z.boolean(),
      key: z.string().describe('short stable id: same fact, same key'),
    }),
  ),
});
export type FrictionCheck = z.infer<typeof frictionCheckSchema>;

export const FRICTION_SYSTEM = `You look at moments where a coding agent learned something late: a developer correction, a failed command that was then replaced, a long exploration before the first edit, or work that did not survive into the final change. For each signal, state the FACT the agent lacked at the start, if there is one.

Rules:
- A fact is knowledge about the repository or the request (a command, where something lives, a convention, an expected behaviour). Facts only: never describe the solution, and never quote or paraphrase code from the final diff.
- source: "developer" if the developer had to say it, "tool" if the agent found out by running or reading something.
- knowableAtStart: true if someone could have told the agent before it started; false if it depended on what the agent found while working.
- Harness noise, tool names and routine steps are not facts ("used Grep", "the command failed"). When a signal carries no fact, leave it out of the answer.
- key: a short, lowercase, stable identifier so the same fact in another session gets the same key.`;

export interface SignalWithContext {
  signal: Signal;
  context: string; // the digest around the signal
}

export function frictionPrompt(items: SignalWithContext[]): string {
  const blocks = items.map(
    (it, i) =>
      `### signal ${i}: ${it.signal.kind} (turn ${it.signal.turn + 1}, after ${Math.round(it.signal.costShare * 100)}% of the session)\n${it.signal.detail}\n\nContext:\n${it.context}`,
  );
  return `${items.length} signals from one session. Answer with facts, using each signal's index.\n\n${blocks.join('\n\n')}`;
}

export const pairAnalysisSchema = z.object({
  differences: z.array(
    z.object({
      key: z.string().describe('short stable id: same difference, same key'),
      text: z.string(),
      kind: z.enum(['context', 'decision', 'verification', 'chance']),
      presentIn: z.enum(['good', 'bad']),
    }),
  ),
});
export type PairAnalysis = z.infer<typeof pairAnalysisSchema>;

export const PAIR_SYSTEM = `You compare two attempts by a coding agent at the same kind of task. The good attempt was cheap and its result was kept; the bad one was costly or failed. You get a digest of each and their metrics.

List what made the difference, each as one of:
- context: something the good attempt knew or was told (or the bad one lacked) about the repository or the request.
- decision: a choice of approach that made one cheaper.
- verification: how one checked its work (a command, a test, a step that caught problems early).
- chance: luck or noise, not something to repeat.

Rules:
- Facts only, as advice that would help the next agent. No code from the final diff, and no names that exist only in the change one attempt made.
- presentIn: the attempt that has it ("good" or "bad").
- key: a short, lowercase, stable identifier so the same difference in another pair gets the same key.
- If no clear difference exists, answer a single difference of kind "chance".`;

export type MetricsLine = Record<string, number | string | null>;

export function pairPrompt(
  goodDigestText: string,
  badDigestText: string,
  metrics: { good: MetricsLine; bad: MetricsLine },
): string {
  const line = (m: MetricsLine) =>
    Object.entries(m)
      .map(([k, v]) => `${k} ${v ?? '?'}`)
      .join(' · ');
  return `## Good attempt\nMetrics: ${line(metrics.good)}\n\n${goodDigestText}\n\n## Bad attempt\nMetrics: ${line(metrics.bad)}\n\n${badDigestText}`;
}

// Second pass over the clusters of one node: embeddings leave near-duplicates
// apart, so a cheap model groups the ones that say the same.
export const MAX_CANONICAL_ITEMS = 80;

export const canonicalSchema = z.object({
  groups: z.array(
    z
      .array(z.number().int())
      .describe('indices of items that say the same thing'),
  ),
});
export type Canonical = z.infer<typeof canonicalSchema>;

export const CANONICAL_SYSTEM = `You get a numbered list of short pieces of advice or observations about coding tasks in one repository. Group the items that say the same thing.

Rules:
- Group only items that would be the same advice to the next agent: same fact, same command, same convention, same practice, however they are worded.
- Never merge opposites or items that differ in an important detail (a different file, command or behaviour).
- When unsure, leave items apart.
- Answer with groups of indices, each with at least two. Items that match nothing are left out.`;

export function canonicalPrompt(texts: string[]): string {
  const lines = texts.map((t, i) => `${i}. ${t.replace(/\s+/g, ' ').trim()}`);
  return `${texts.length} items. Answer with groups of indices.\n\n${lines.join('\n')}`;
}
