import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { replayRuns } from '../db/schema.js';

// Results of a with/without comparison, uploaded by the script that ran it.
export const replayUploadSchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name'),
  experiment: z.string().min(1).max(100),
  model: z.string().min(1).max(100),
  runs: z
    .array(
      z.strictObject({
        task: z.string().min(1).max(100),
        side: z.enum(['with', 'without']),
        run: z.int().min(1),
        prompt: z.string().max(10_000),
        sessionId: z.string().max(200).nullable(),
        costUsd: z.number().nullable(),
        turns: z.int().nullable(),
        durationS: z.number().nullable(),
        checkPassed: z.boolean(),
        patchLines: z.int().min(0),
        evaluation: z
          .strictObject({
            hiddenPassed: z.int().min(0).optional(), // acceptance tests the agent never saw
            hiddenTotal: z.int().min(0).optional(),
            testsRun: z.boolean().optional(), // the agent's own tests run under the repo's check
            judge: z.enum(['win', 'loss', 'tie']).optional(), // blind pairwise verdict for this run
            judgeReason: z.string().max(2000).optional(),
            files: z.array(z.string().max(300)).max(200).optional(),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(500),
});
export type ReplayUpload = z.infer<typeof replayUploadSchema>;

@Injectable()
export class ReplaysRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async save(u: ReplayUpload): Promise<number> {
    const rows = u.runs.map((r) => ({
      ...r,
      repo: u.repo,
      experiment: u.experiment,
      model: u.model,
    }));
    await this.db
      .insert(replayRuns)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          replayRuns.repo,
          replayRuns.experiment,
          replayRuns.task,
          replayRuns.side,
          replayRuns.run,
        ],
        set: {
          model: sql`excluded.model`,
          prompt: sql`excluded.prompt`,
          sessionId: sql`excluded.session_id`,
          costUsd: sql`excluded.cost_usd`,
          turns: sql`excluded.turns`,
          durationS: sql`excluded.duration_s`,
          checkPassed: sql`excluded.check_passed`,
          patchLines: sql`excluded.patch_lines`,
          evaluation: sql`excluded.evaluation`,
        },
      });
    return rows.length;
  }
}
