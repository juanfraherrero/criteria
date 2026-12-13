import { z } from 'zod';

// What Criteria's prompt hook sends (docs/advise-api.md, internal/advise).
export const adviseRequestSchema = z.strictObject({
  installationId: z.string().max(200),
  agent: z.string().max(40),
  sessionId: z.string().max(200),
  cwd: z.string().max(4096).optional(),
  repo: z.string().max(300).optional(),
  branch: z.string().max(300).optional(),
  prompt: z.string().max(100_000),
  // CRITERIA_ADVISE_MODE: whether the advice asks the developer or assumes.
  mode: z.enum(['ask', 'assume']).default('ask'),
  // Set when this session replays another for an evaluation (the same marker
  // the ingest API takes): with = the original's advice, without = none.
  eval: z
    .strictObject({
      of: z.string().max(200),
      side: z.enum(['with', 'without']),
    })
    .optional(),
});
export type AdviseRequest = z.infer<typeof adviseRequestSchema>;
