import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  adviceLog,
  attemptAnalyses,
  attempts,
  embeddings,
  insights,
} from '../db/schema.js';
import type { AdviceInsight, Neighbour } from './advise.logic.js';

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

  activeInsights(repo: string, category: string): Promise<AdviceInsight[]> {
    return this.db
      .select({ id: insights.id, kind: insights.kind, text: insights.text })
      .from(insights)
      .where(
        and(
          eq(insights.repo, repo),
          eq(insights.category, category),
          eq(insights.active, true),
        ),
      )
      .orderBy(insights.createdAt);
  }

  async log(row: typeof adviceLog.$inferInsert): Promise<void> {
    await this.db.insert(adviceLog).values(row);
  }
}
