import { z } from 'zod';

// What the LLM steps return, and what the endpoints take. The analysis
// prompts change these; PROMPT_VERSION marks which version made a row.
export const PROMPT_VERSION = 'v1';

export const CATEGORIES = [
  'ux',
  'endpoint',
  'tests',
  'data',
  'infra',
  'docs',
  'other',
] as const;

// What a first prompt can carry (docs: plan.md → Fase 4).
export const ELEMENTS = [
  'objective', // what to build or fix
  'location', // file, screen, component, module
  'pattern', // an existing thing to imitate
  'expected_behavior', // what done looks like, acceptance criteria
  'verification', // how to check it: command, test
  'constraints', // what not to do or touch
  'scope', // how far to go
] as const;

export const attemptAnalysisSchema = z.object({
  category: z.enum(CATEGORIES),
  intent: z
    .string()
    .describe(
      'One sentence: what the developer wanted, without how it was solved.',
    ),
  elements: z
    .array(
      z.object({
        element: z.enum(ELEMENTS),
        present: z.boolean(),
        quote: z
          .string()
          .nullable()
          .describe('The words of the first prompt that carry it, or null.'),
      }),
    )
    .describe(
      'Every element of the list, once, as found in the FIRST prompt only.',
    ),
  late: z
    .array(
      z.object({
        fact: z
          .string()
          .describe(
            'What the agent needed to know, as a fact about the repo or the request.',
          ),
        source: z
          .enum(['developer', 'tool'])
          .describe(
            'developer: a later prompt said it. tool: the agent found it by running or reading something.',
          ),
        where: z
          .string()
          .describe('e.g. "turn 1, steps 1-3" or "turn 2 prompt".'),
        cost: z
          .enum(['low', 'medium', 'high'])
          .describe('How much work it took before the agent knew it.'),
      }),
    )
    .describe(
      'Facts the agent needed that were NOT in the first prompt. Empty if none.',
    ),
});
export type AttemptAnalysis = z.infer<typeof attemptAnalysisSchema>;

export const synthesisSchema = z.object({
  insights: z.array(
    z.object({
      kind: z
        .enum(['repo', 'intent'])
        .describe(
          'repo: a fact about the repository the agent can be told. intent: something only the developer knows, that a prompt should say.',
        ),
      text: z
        .string()
        .describe(
          'At most two lines, actionable, addressed to the coding agent.',
        ),
      appliesWhen: z
        .string()
        .describe('The kind of task it applies to, in one line.'),
      evidence: z
        .array(z.object({ attempt: z.string(), detail: z.string() }))
        .describe(
          'The attempts (by branch) that show it, and what happened in each.',
        ),
      savings: z
        .string()
        .describe(
          'What knowing it up front would have saved, from the metrics.',
        ),
    }),
  ),
});
export type Synthesis = z.infer<typeof synthesisSchema>;

export const insightsRequestSchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name'),
  force: z.boolean().default(false), // re-analyse attempts already analysed
});
export type InsightsRequest = z.infer<typeof insightsRequestSchema>;
