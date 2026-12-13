import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  AnalysisRepository,
  sessionIdsOf,
  toPart,
} from '../../analysis/analysis.repository.js';
import type { AttemptPart } from '../../analysis/link.js';
import type { DigestEvent } from '../../analysis/digest.js';
import { PROMPT_VERSION } from '../../analysis/insights.schemas.js';
import {
  attemptAnalyses,
  attempts,
  attemptSessions,
  embeddings,
  features,
  groupMembers,
  groups,
  insights,
} from '../../db/schema.js';
import { DEFAULT_WORKSPACE } from '../../ingest/ingest.repository.js';
import type { PrFile } from '../complexity/complexity.js';

// An analysed attempt of the repo.
export interface AttemptInfo {
  id: string;
  outcome: string;
  featureId: string | null;
  prNumber: number | null; // of the feature
  closes: number[]; // issues the feature's pull request closes
  files: PrFile[] | null; // null: no pull request
  sessionIds: string[];
  parts: AttemptPart[];
  costUsd: number | null; // as stored by the sync; null: read it from the events
  analyzedAt: string; // ISO, when its analysis was written
}

export interface NodeInfo {
  id: string;
  category: string;
  parentId: string | null;
  depth: number;
  name: string | null;
  extractHash: string | null;
  members: string[];
}

// One insight to store for a node.
export interface InsightDraft {
  source: 'friction' | 'pattern' | 'contrast';
  kind: 'fact' | 'ask' | 'playbook' | 'done';
  text: string;
  steps: string[] | null;
  evidence: { attempt: string; detail: string }[];
  evidenceCount: number;
  savingUsd: number | null;
  model: string;
}

// What the service needs from storage; unit tests fake it.
export interface ExtractStore {
  attempts(repo: string): Promise<AttemptInfo[]>;
  nodes(repo: string): Promise<NodeInfo[]>;
  eventsOf(parts: AttemptPart[]): Promise<DigestEvent[]>;
  taskVectors(
    attemptIds: string[],
    model: string,
  ): Promise<Map<string, number[]>>;
  replaceNodeInsights(
    repo: string,
    node: { id: string; category: string; name: string | null },
    drafts: InsightDraft[],
    hash: string,
  ): Promise<void>;
}

export const EXTRACT_STORE = Symbol('EXTRACT_STORE');

@Injectable()
export class ExtractRepository implements ExtractStore {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly events: AnalysisRepository,
  ) {}

  async attempts(repo: string): Promise<AttemptInfo[]> {
    const rows = await this.db
      .select({
        id: attempts.id,
        outcome: attempts.outcome,
        featureId: attempts.featureId,
        data: attempts.data,
        featureData: features.data,
        prNumber: features.prNumber,
        analyzedAt: attemptAnalyses.createdAt,
      })
      .from(attempts)
      .innerJoin(
        attemptAnalyses,
        and(
          eq(attemptAnalyses.attemptId, attempts.id),
          eq(attemptAnalyses.promptVersion, PROMPT_VERSION),
        ),
      )
      .leftJoin(features, eq(features.id, attempts.featureId))
      .where(eq(attempts.repo, repo))
      .orderBy(attempts.id);
    const sessions = await this.db
      .select({
        attemptId: attemptSessions.attemptId,
        sessionId: attemptSessions.sessionId,
        subagentId: attemptSessions.subagentId,
      })
      .from(attemptSessions)
      .innerJoin(attempts, eq(attempts.id, attemptSessions.attemptId))
      .where(eq(attempts.repo, repo));
    const partsOf = new Map<string, AttemptPart[]>();
    for (const s of sessions) {
      partsOf.set(s.attemptId, [
        ...(partsOf.get(s.attemptId) ?? []),
        toPart(s),
      ]);
    }
    return rows.map((r) => {
      const fd = r.featureData as {
        files?: Partial<PrFile>[];
        closes?: unknown;
      } | null;
      const cost = (r.data as { metrics?: { costUsd?: unknown } }).metrics
        ?.costUsd;
      return {
        id: r.id,
        outcome: r.outcome,
        featureId: r.featureId,
        prNumber: r.prNumber ?? null,
        closes: Array.isArray(fd?.closes)
          ? fd.closes.filter((n): n is number => Number.isInteger(n))
          : [],
        files:
          r.featureId && fd
            ? (fd.files ?? []).map((f) => ({
                path: f.path ?? '',
                additions: f.additions ?? 0,
                deletions: f.deletions ?? 0,
                status: f.status ?? 'modified',
              }))
            : null,
        sessionIds: sessionIdsOf(partsOf.get(r.id) ?? []),
        parts: partsOf.get(r.id) ?? [],
        costUsd: typeof cost === 'number' ? cost : null,
        analyzedAt: r.analyzedAt.toISOString(),
      };
    });
  }

  async nodes(repo: string): Promise<NodeInfo[]> {
    const nodes = await this.db
      .select()
      .from(groups)
      .where(eq(groups.repo, repo))
      .orderBy(groups.depth, groups.id);
    const members = await this.db
      .select({
        groupId: groupMembers.groupId,
        attemptId: groupMembers.attemptId,
      })
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(eq(groups.repo, repo));
    const membersOf = new Map<string, string[]>();
    for (const m of members) {
      membersOf.set(m.groupId, [
        ...(membersOf.get(m.groupId) ?? []),
        m.attemptId,
      ]);
    }
    return nodes.map((n) => ({
      id: n.id,
      category: n.category,
      parentId: n.parentId,
      depth: n.depth,
      name: n.name,
      extractHash: n.extractHash,
      members: membersOf.get(n.id) ?? [],
    }));
  }

  eventsOf(parts: AttemptPart[]): Promise<DigestEvent[]> {
    return this.events.eventsOf(parts);
  }

  async taskVectors(
    attemptIds: string[],
    model: string,
  ): Promise<Map<string, number[]>> {
    const out = new Map<string, number[]>();
    if (!attemptIds.length) return out;
    const rows = await this.db
      .select({ id: embeddings.subjectId, vector: embeddings.embedding })
      .from(embeddings)
      .where(
        and(
          eq(embeddings.subjectType, 'attempt'),
          eq(embeddings.kind, 'task'),
          eq(embeddings.model, model),
          inArray(embeddings.subjectId, attemptIds),
        ),
      );
    for (const r of rows) out.set(r.id, r.vector);
    return out;
  }

  // The node's pipeline insights are replaced, in one transaction. The
  // `legacy` ones (per category, from the older synthesis) stay.
  async replaceNodeInsights(
    repo: string,
    node: { id: string; category: string; name: string | null },
    drafts: InsightDraft[],
    hash: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(insights)
        .where(
          and(
            eq(insights.repo, repo),
            eq(insights.nodeId, node.id),
            ne(insights.source, 'legacy'),
          ),
        );
      if (drafts.length) {
        await tx.insert(insights).values(
          drafts.map((d) => ({
            workspaceId: DEFAULT_WORKSPACE,
            repo,
            category: node.category,
            kind: d.kind,
            text: d.text,
            appliesWhen: node.name ?? node.category,
            evidence: d.evidence,
            savings: d.savingUsd === null ? '' : `~$${d.savingUsd.toFixed(2)}`,
            model: d.model,
            promptVersion: 'pipeline-v1',
            nodeId: node.id,
            source: d.source,
            deliverKind: d.kind,
            steps: d.steps,
            evidenceCount: d.evidenceCount,
            savingUsd: d.savingUsd,
          })),
        );
      }
      await tx
        .update(groups)
        .set({ extractHash: hash, updatedAt: sql`now()` })
        .where(eq(groups.id, node.id));
    });
  }
}
