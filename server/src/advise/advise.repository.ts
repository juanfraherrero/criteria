import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNotNull, ne, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  adviceLog,
  attemptAnalyses,
  attempts,
  embeddings,
  groups,
  insights,
} from '../db/schema.js';
import type { AdviceInsight, Neighbour } from './advise.logic.js';
import type { TreeNode } from './advise.walk.js';

export interface LoggedAnswer {
  block: string | null;
  category: string | null;
  similarity: number | null;
  insightIds: string[];
  nodeId: string | null;
  fit: string | null;
  kinds: string[];
}

export interface NodeInsight {
  id: string;
  deliverKind: string | null;
  text: string;
  steps: string[] | null;
  evidenceCount: number;
  savingUsd: number | null;
}

export interface RepoTree {
  nodes: TreeNode[];
  insights: Map<string, NodeInsight[]>; // pipeline insights, by node id
  legacy: Map<string, NodeInsight[]>; // active legacy insights, by category
}

// A legacy insight as the block delivers it: `repo` is a fact, `intent` is
// something to ask; its evidence is the attempts it cites; nothing measured.
export function legacyDeliverable(r: {
  id: string;
  kind: string;
  text: string;
  evidence: unknown;
}): NodeInsight | null {
  const deliverKind =
    r.kind === 'repo' ? 'fact' : r.kind === 'intent' ? 'ask' : null;
  if (!deliverKind) return null;
  return {
    id: r.id,
    deliverKind,
    text: r.text,
    steps: null,
    evidenceCount: Array.isArray(r.evidence) ? r.evidence.length : 0,
    savingUsd: null,
  };
}

@Injectable()
export class AdviseRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  // The analysed attempts of a repo closest to a vector (cosine, HNSW).
  async nearest(
    repo: string,
    vector: number[],
    model: string,
    promptVersion: string,
    k = 7,
  ): Promise<Neighbour[]> {
    const v = sql`${JSON.stringify(vector)}::vector`;
    const rows = await this.db
      .select({
        attemptId: attempts.id,
        category: attemptAnalyses.category,
        similarity: sql<number>`1 - (${embeddings.embedding} <=> ${v})`,
      })
      .from(embeddings)
      .innerJoin(attempts, eq(attempts.id, embeddings.subjectId))
      .innerJoin(
        attemptAnalyses,
        and(
          eq(attemptAnalyses.attemptId, attempts.id),
          eq(attemptAnalyses.promptVersion, promptVersion),
        ),
      )
      .where(
        and(
          eq(embeddings.subjectType, 'attempt'),
          eq(embeddings.kind, 'attempt'),
          eq(embeddings.model, model),
          eq(attempts.repo, repo),
        ),
      )
      .orderBy(sql`${embeddings.embedding} <=> ${v}`)
      .limit(k);
    return rows.map((r) => ({ ...r, similarity: Number(r.similarity) }));
  }

  // Legacy path only: pipeline insights (any other source) hang from group nodes.
  activeInsights(repo: string, category: string): Promise<AdviceInsight[]> {
    return this.db
      .select({ id: insights.id, kind: insights.kind, text: insights.text })
      .from(insights)
      .where(
        and(
          eq(insights.repo, repo),
          eq(insights.category, category),
          eq(insights.active, true),
          eq(insights.source, 'legacy'),
        ),
      )
      .orderBy(insights.createdAt);
  }

  // Advice is for a session's first prompt: any row means it was answered.
  async hasAnswered(sessionId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: adviceLog.id })
      .from(adviceLog)
      .where(eq(adviceLog.sessionId, sessionId))
      .limit(1);
    return rows.length > 0;
  }

  // What the first prompt of a session was answered with.
  async firstAnswer(sessionId: string): Promise<LoggedAnswer | null> {
    const [row] = await this.db
      .select({
        block: adviceLog.block,
        category: adviceLog.category,
        similarity: adviceLog.similarity,
        insightIds: adviceLog.insightIds,
        nodeId: adviceLog.nodeId,
        fit: adviceLog.fit,
        kinds: adviceLog.kinds,
      })
      .from(adviceLog)
      .where(eq(adviceLog.sessionId, sessionId))
      .orderBy(adviceLog.createdAt)
      .limit(1);
    return row
      ? {
          ...row,
          insightIds: row.insightIds as string[],
          kinds: row.kinds as string[],
        }
      : null;
  }

  // The repo's group nodes, the pipeline insights hanging from them, and the
// legacy insights of each category (delivered with the tree's).
  async tree(repo: string): Promise<RepoTree> {
    const nodes = await this.db
      .select({
        id: groups.id,
        category: groups.category,
        parentId: groups.parentId,
        depth: groups.depth,
        centroid: groups.centroid,
        members: groups.members,
        name: groups.name,
      })
      .from(groups)
      .where(eq(groups.repo, repo))
      .orderBy(groups.depth, groups.id);
    if (nodes.length === 0)
      return { nodes, insights: new Map(), legacy: new Map() };
    const rows = await this.db
      .select({
        id: insights.id,
        nodeId: insights.nodeId,
        deliverKind: insights.deliverKind,
        text: insights.text,
        steps: insights.steps,
        evidenceCount: insights.evidenceCount,
        savingUsd: insights.savingUsd,
      })
      .from(insights)
      .where(
        and(
          eq(insights.repo, repo),
          eq(insights.active, true),
          ne(insights.source, 'legacy'),
          isNotNull(insights.nodeId),
        ),
      )
      .orderBy(insights.id);
    const byNode = new Map<string, NodeInsight[]>();
    for (const r of rows) {
      const list = byNode.get(r.nodeId!) ?? [];
      list.push({ ...r, steps: r.steps as string[] | null });
      byNode.set(r.nodeId!, list);
    }
    const old = await this.db
      .select({
        id: insights.id,
        category: insights.category,
        kind: insights.kind,
        text: insights.text,
        evidence: insights.evidence,
      })
      .from(insights)
      .where(
        and(
          eq(insights.repo, repo),
          eq(insights.active, true),
          eq(insights.source, 'legacy'),
        ),
      )
      .orderBy(insights.createdAt, insights.id);
    const legacy = new Map<string, NodeInsight[]>();
    for (const r of old) {
      const d = legacyDeliverable(r);
      if (d) legacy.set(r.category, [...(legacy.get(r.category) ?? []), d]);
    }
    return { nodes, insights: byNode, legacy };
  }

  async log(row: typeof adviceLog.$inferInsert): Promise<void> {
    await this.db.insert(adviceLog).values(row);
  }
}
