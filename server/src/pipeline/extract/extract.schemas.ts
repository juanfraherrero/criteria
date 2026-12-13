import { z } from 'zod';

// Cosine at which two texts are one: lower merges more.
export const similarityThresholdSchema = z.number().min(0.5).max(0.95);

export const extractRequestSchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name'),
  // Attempts per complexity needed to trust an expected cost (default 10).
  minCount: z.number().int().min(1).max(1000).optional(),
  similarityThreshold: similarityThresholdSchema.optional(),
  // Redo every node even when its extract_hash is unchanged (after a code change).
  force: z.boolean().optional(),
});
export type ExtractRequest = z.infer<typeof extractRequestSchema>;

export type InsightSource = 'friction' | 'pattern' | 'contrast';

// What one node's extraction saw at each step: where the recall goes.
export interface NodeDiagnostics {
  signals: number; // found in the members' digests
  signalsSent: number; // sent to the LLM (capped per attempt)
  factsKept: number; // facts the LLM kept as knowable at the start
  factClusters: number; // groups of facts, by key and by meaning
  factClustersAfterLlm: number; // after the LLM merged clusters that say the same
  rated: { good: number; costly: number; failed: number; nullCost: number };
  pairs: { sameFeature: number; twin: number }; // built
  pairsAnalysed: number; // after the cap, sent to the LLM
  differences: number; // that are not chance
  differenceClusters: number;
  differenceClustersAfterLlm: number;
}

export const emptyDiagnostics = (): NodeDiagnostics => ({
  signals: 0,
  signalsSent: 0,
  factsKept: 0,
  factClusters: 0,
  factClustersAfterLlm: 0,
  rated: { good: 0, costly: 0, failed: 0, nullCost: 0 },
  pairs: { sameFeature: 0, twin: 0 },
  pairsAnalysed: 0,
  differences: 0,
  differenceClusters: 0,
  differenceClustersAfterLlm: 0,
});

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
    diagnostics: NodeDiagnostics;
  }[];
  skipped: string[]; // node ids whose members and analyses did not change
  usage: { model: string; inputTokens: number; outputTokens: number }[];
}
