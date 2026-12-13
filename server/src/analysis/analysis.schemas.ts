import { z } from 'zod';

export const syncRequestSchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name'),
  // A branch with sessions but no pull request, quiet this long, is abandoned.
  abandonAfterHours: z
    .number()
    .positive()
    .max(24 * 365)
    .default(24),
});

export type SyncRequest = z.infer<typeof syncRequestSchema>;

export interface SyncResult {
  repo: string;
  defaultBranch: string;
  features: { total: number; merged: number; closed: number; open: number };
  attempts: Record<'merged' | 'closed' | 'abandoned' | 'in_progress', number>;
}
