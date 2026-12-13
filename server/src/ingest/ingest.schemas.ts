import { z } from 'zod';

// The envelope Criteria sends: strict, so a typo or an unknown field is a 400
// for the whole request. What each event carries in `payload` is checked
// separately, per source (sources.ts), event by event.

const id = z.string().min(1).max(200);

export const installationSchema = z.strictObject({
  id: z.uuid(),
  host: z.string().max(255),
  osUser: z.string().max(255),
  thoughtVersion: z.string().max(64), // Fixed wire key for /v1/events.
});

export const ingestEventSchema = z.strictObject({
  // Assigned by Criteria, increasing per installation: (installation, seq) is
  // the event's identity, so a retry stores nothing twice.
  seq: z.int().nonnegative(),
  agent: z.enum(['claude', 'codex']),
  kind: z.enum(['hook', 'transcript', 'turn', 'usage']),
  sessionId: id, // the agent's own session_id
  subagentId: id.optional(), // set for a subagent's transcript lines
  turnId: id.optional(), // hint: the last prompt id Criteria saw in this transcript
  readAt: z.iso.datetime({ offset: true }), // when Criteria read it; captured_at falls back to it
  file: z.string().max(1024).optional(), // the transcript a line came from
  // Where the session stood in git (SessionStart and prompt hooks): session_refs.
  git: z
    .strictObject({
      repo: z.string().max(300).optional(), // owner/name
      branch: z.string().max(300).optional(),
      commit: z.string().max(64).optional(),
    })
    .optional(),
  // Set on sessions replayed for an evaluation: stored in sessions.data.eval.
  eval: z
    .strictObject({
      of: z.string().max(200), // the original session's id
      side: z.enum(['with', 'without']),
    })
    .optional(),
  payload: z.json(), // hook input, transcript line, turn record or usage snapshot
});

export const ingestBatchSchema = z
  .strictObject({
    installation: installationSchema,
    events: z.array(ingestEventSchema).min(1).max(500),
  })
  .refine(
    (batch) =>
      new Set(batch.events.map((e) => e.seq)).size === batch.events.length,
    { message: 'seq must be unique within a batch', path: ['events'] },
  );

export type Installation = z.infer<typeof installationSchema>;
export type IngestEvent = z.infer<typeof ingestEventSchema>;
export type IngestBatch = z.infer<typeof ingestBatchSchema>;

export interface IngestResult {
  accepted: number; // stored now
  duplicates: number; // valid, but already stored (a retry)
  rejected: { seq: number; issues: string[] }[]; // not stored: see issues
}
