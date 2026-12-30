import { z } from 'zod';

const repo = z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name');
const files = z.array(z.string().trim().min(1).max(300)).max(20).default([]);

export const writeNoteSchema = z.strictObject({
  clientId: z.string().trim().min(8).max(64),
  repo,
  swarm: z.string().trim().max(200).optional().default(''),
  agent: z.string().trim().min(1).max(40),
  sessionId: z.string().trim().min(1).max(200),
  installationId: z.uuid(),
  kind: z.enum(['pitfall', 'fix', 'fact', 'warning']),
  text: z.string().trim().min(1).max(600),
  files,
  commit: z.string().trim().max(64).optional().default(''),
  branch: z.string().trim().max(300).optional().default(''),
  scope: z.enum(['swarm', 'repo']).default('swarm'),
});
export type WriteNote = z.infer<typeof writeNoteSchema>;

export const pullQuerySchema = z.strictObject({
  repo,
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});
export type PullQuery = z.infer<typeof pullQuerySchema>;

export const searchSchema = z.strictObject({
  repo,
  query: z.string().trim().min(1).max(500),
  files,
  limit: z.number().int().min(1).max(50).default(10),
});
export type SearchNotes = z.infer<typeof searchSchema>;

export const voteSchema = z.strictObject({
  vote: z.enum(['confirm', 'refute']),
  reason: z.string().trim().max(500).optional().default(''),
  installationId: z.uuid(),
  sessionId: z.string().trim().min(1).max(200),
});
export type VoteNote = z.infer<typeof voteSchema>;

export const noteIdParam = z.string().trim().min(1).max(64);

export const deliveriesSchema = z.strictObject({
  installationId: z.uuid(),
  items: z
    .array(
      z.strictObject({
        noteId: z.string().trim().min(1).max(64),
        sessionId: z.string().trim().min(1).max(200),
        at: z.coerce.date(),
      }),
    )
    .max(500),
});
export type Deliveries = z.infer<typeof deliveriesSchema>;

export const repoQuerySchema = z.strictObject({ repo });
export type RepoQuery = z.infer<typeof repoQuerySchema>;
