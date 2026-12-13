import { Injectable } from '@nestjs/common';
import type { AttemptPart } from './link.js';
import { toPart } from './analysis.repository.js';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  attemptAnalyses,
  attempts,
  attemptSessions,
  embeddings,
  features,
  insights,
} from '../db/schema.js';
import { DEFAULT_WORKSPACE } from '../ingest/ingest.repository.js';
import type { Synthesis } from './insights.schemas.js';
import type { Usage } from './llm.js';

export interface AttemptRow {
  id: string;
  branch: string;
  outcome: string;
  data: Record<string, unknown>;
  sessionIds: string[];
  parts: AttemptPart[];
  pr: { title: string; body: string; files: string[] } | null;
}

export interface AnalysisRow {
  attemptId: string;
  category: string;
  output: unknown;
}

export type InsightRow = typeof insights.$inferSelect;

@Injectable()
export class InsightsRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async attemptsOf(repo: string): Promise<AttemptRow[]> {
    const rows = await this.db
      .select({
        id: attempts.id,
        branch: attempts.branch,
        outcome: attempts.outcome,
        data: attempts.data,
        sessionId: attemptSessions.sessionId,
        subagentId: attemptSessions.subagentId,
        title: features.title,
        featureData: features.data,
      })
      .from(attempts)
      .innerJoin(attemptSessions, eq(attemptSessions.attemptId, attempts.id))
      .leftJoin(features, eq(features.id, attempts.featureId))
      .where(eq(attempts.repo, repo));
    const by = new Map<string, AttemptRow>();
    for (const r of rows) {
      let a = by.get(r.id);
      if (!a) {
        const fd = (r.featureData ?? {}) as {
          body?: string;
          files?: { path: string }[];
        };
        a = {
          id: r.id,
          branch: r.branch,
          outcome: r.outcome,
          data: r.data as Record<string, unknown>,
          sessionIds: [],
          parts: [],
          pr: r.title
            ? {
                title: r.title,
                body: fd.body ?? '',
                files: (fd.files ?? []).map((f) => f.path),
              }
            : null,
        };
        by.set(r.id, a);
      }
      if (!a.sessionIds.includes(r.sessionId)) a.sessionIds.push(r.sessionId);
      a.parts.push(toPart(r));
    }
    return [...by.values()];
  }

  async analyses(
    attemptIds: string[],
    promptVersion: string,
  ): Promise<AnalysisRow[]> {
    if (!attemptIds.length) return [];
    const rows = await this.db
      .select({
        attemptId: attemptAnalyses.attemptId,
        category: attemptAnalyses.category,
        output: attemptAnalyses.output,
      })
      .from(attemptAnalyses)
      .where(eq(attemptAnalyses.promptVersion, promptVersion));
    const wanted = new Set(attemptIds);
    return rows.filter((r) => wanted.has(r.attemptId));
  }

  async saveAnalysis(
    attemptId: string,
    promptVersion: string,
    category: string,
    output: unknown,
    usage: Usage,
  ): Promise<void> {
    await this.db
      .insert(attemptAnalyses)
      .values({
        attemptId,
        promptVersion,
        model: usage.model,
        category,
        output,
        usage,
      })
      .onConflictDoUpdate({
        target: [attemptAnalyses.attemptId, attemptAnalyses.promptVersion],
        // createdAt moves with the analysis: stage C hashes it to see changes.
        set: {
          category,
          output,
          usage,
          model: usage.model,
          createdAt: sql`now()`,
        },
      });
  }

  // Attempts (of these) that have no embedding for the model yet.
  async withoutEmbedding(
    attemptIds: string[],
    model: string,
  ): Promise<string[]> {
    if (!attemptIds.length) return [];
    const have = await this.db
      .select({ id: embeddings.subjectId })
      .from(embeddings)
      .where(
        and(
          eq(embeddings.subjectType, 'attempt'),
          eq(embeddings.kind, 'attempt'),
          eq(embeddings.model, model),
          inArray(embeddings.subjectId, attemptIds),
        ),
      );
    const done = new Set(have.map((h) => h.id));
    return attemptIds.filter((id) => !done.has(id));
  }

  async saveEmbeddings(
    model: string,
    rows: { attemptId: string; text: string; vector: number[] }[],
  ): Promise<void> {
    if (!rows.length) return;
    await this.db
      .insert(embeddings)
      .values(
        rows.map((r) => ({
          subjectType: 'attempt',
          subjectId: r.attemptId,
          model,
          text: r.text,
          embedding: r.vector,
        })),
      )
      .onConflictDoUpdate({
        target: [
          embeddings.subjectType,
          embeddings.subjectId,
          embeddings.model,
          embeddings.kind,
        ],
        set: { text: sql`excluded.text`, embedding: sql`excluded.embedding` },
      });
  }

  // A category's new insights replace its active ones, in one transaction.
  async replaceInsights(
    repo: string,
    category: string,
    found: Synthesis['insights'],
    model: string,
    promptVersion: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(insights)
        .set({ active: false })
        .where(
          and(
            eq(insights.repo, repo),
            eq(insights.category, category),
            eq(insights.active, true),
          ),
        );
      if (!found.length) return;
      await tx.insert(insights).values(
        found.map((i) => ({
          workspaceId: DEFAULT_WORKSPACE,
          repo,
          category,
          kind: i.kind,
          text: i.text,
          appliesWhen: i.appliesWhen,
          evidence: i.evidence,
          savings: i.savings,
          model,
          promptVersion,
        })),
      );
    });
  }

  active(repo: string): Promise<InsightRow[]> {
    return this.db
      .select()
      .from(insights)
      .where(and(eq(insights.repo, repo), eq(insights.active, true)))
      .orderBy(insights.category, insights.kind, insights.createdAt);
  }
}
