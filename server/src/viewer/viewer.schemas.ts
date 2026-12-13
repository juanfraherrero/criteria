import { z } from 'zod';
import { similarityThresholdSchema } from '../pipeline/extract/extract.schemas.js';

export const loginSchema = z.strictObject({
  password: z.string().min(1).max(512),
  rememberMe: z.boolean().optional(),
});
export type Login = z.infer<typeof loginSchema>;

export const sessionsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type SessionsQuery = z.infer<typeof sessionsQuerySchema>;

export const eventsQuerySchema = z.strictObject({
  after: z.coerce.number().int().min(0).default(0), // the last seq the page has
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});
export type EventsQuery = z.infer<typeof eventsQuerySchema>;

export const repoQuerySchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name'),
});
export type RepoQuery = z.infer<typeof repoQuerySchema>;

export const ownerParam = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/);
export const uuidParam = z.uuid();
export const seqParam = z.coerce.number().int().min(1);

// The Engine view's actions. The pipeline's thresholds are optional: the view
// lowers them for small repos.
export const engineRunSchema = z.strictObject({
  repo: repoQuerySchema.shape.repo,
});
export type EngineRun = z.infer<typeof engineRunSchema>;
export const enginePipelineSchema = z.strictObject({
  repo: repoQuerySchema.shape.repo,
  minSplit: z.int().min(2).max(10_000).optional(),
  minLeaf: z.int().min(1).max(10_000).optional(),
  minCount: z.int().min(1).max(1000).optional(),
  similarityThreshold: similarityThresholdSchema.optional(),
});
export type EnginePipeline = z.infer<typeof enginePipelineSchema>;
