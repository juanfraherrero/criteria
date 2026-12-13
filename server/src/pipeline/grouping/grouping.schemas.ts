import { z } from 'zod';
import { similarityThresholdSchema } from '../extract/extract.schemas.js';

export const groupingRequestSchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name'),
  // A node splits while it has at least minSplit members and each half at
  // least minLeaf. Small repos (the demo) lower them: 3 and 2.
  minSplit: z.int().min(2).max(10_000).default(10),
  minLeaf: z.int().min(1).max(10_000).default(5),
  // Attempts per complexity needed to trust an expected cost in extraction.
  minCount: z.int().min(1).max(1000).optional(),
  similarityThreshold: similarityThresholdSchema.optional(),
  // Extraction ignores extract_hash and redoes every node.
  force: z.boolean().optional(),
});
export type GroupingRequest = z.infer<typeof groupingRequestSchema>;

export interface GroupingResult {
  repo: string;
  categories: {
    category: string;
    attempts: number;
    nodes: number;
    depth: number; // levels below the root: 0 is a root alone
  }[];
  unsureRate: number;
  alarms: {
    newCategory: boolean; // unsureRate above NEW_CATEGORY_RATE
    noFit: { nodeId: string; items: string[] }[];
  };
}

export const nodeNameSchema = z.object({
  name: z
    .string()
    .describe('A name of 2 to 5 words for what these tasks have in common.'),
});
