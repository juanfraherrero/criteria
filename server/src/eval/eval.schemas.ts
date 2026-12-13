import { z } from 'zod';

// GET /v1/eval/seed/:sessionId: what `criteria eval` needs to replay a session
// in a clean checkout (docs/eval.md).
export const sessionIdSchema = z.string().min(1).max(200);

export const seedSchema = z.strictObject({
  sessionId: z.string(), // the agent's session id, as asked
  repo: z.string().nullable(), // owner/name
  baseCommit: z.string().nullable(), // HEAD at the session's first prompt
  prompt: z.string(), // the first developer prompt
  adviceBlock: z.string().nullable(), // what Criteria injected on it, if stored
  feature: z
    .strictObject({
      prNumber: z.int(),
      merged: z.boolean(),
      mergeCommit: z.string().nullable(),
      testFiles: z.array(z.string()), // the PR's changed files that look like tests
    })
    .nullable(), // null when the session's attempt has no pull request
});
export type Seed = z.infer<typeof seedSchema>;
