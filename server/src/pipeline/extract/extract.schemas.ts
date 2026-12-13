import { z } from 'zod';

export const extractRequestSchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name'),
});
export type ExtractRequest = z.infer<typeof extractRequestSchema>;

export type InsightSource = 'friction' | 'pattern' | 'contrast';

export interface ExtractResult {
  repo: string;
  // Every node, deepest first. `counts` is what the run wrote; a skipped node
  // keeps its earlier insights and reports zeros.
  nodes: {
    nodeId: string;
    category: string;
    depth: number;
    members: number;
    skipped: boolean;
    counts: Record<InsightSource, number>;
  }[];
  skipped: string[]; // node ids whose members and analyses did not change
  usage: { model: string; inputTokens: number; outputTokens: number }[];
}
