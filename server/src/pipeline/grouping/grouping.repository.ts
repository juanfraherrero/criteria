import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  attemptAnalyses,
  attempts,
  categoryModels,
  embeddings,
  features,
  groupMembers,
  groups,
} from '../../db/schema.js';
import { PROMPT_VERSION } from '../../analysis/insights.schemas.js';
import type { Model } from './classifier.js';
import type { GroupNode } from './tree.js';

// An analysed attempt, with what its task text is made of.
export interface TaskInput {
  attemptId: string;
  category: string; // the Haiku label
  intent: string;
  prTitle: string | null;
  prBody: string | null;
}

export interface StoredTrees {
  version: number; // 0 when nothing is stored
  trees: Map<string, GroupNode>; // by category
  names: Map<string, string | null>; // by node id
}

export interface NodeRow {
  id: string;
  category: string;
  parentId: string | null;
  depth: number;
  centroid: number[];
  members: string[];
  name: string | null;
  noFit: string[];
}

export interface SaveTrees {
  version: number;
  nodes: NodeRow[];
  model: { model: Model; labels: string[]; unsureRate: number } | null;
}

// What the service needs from storage; unit tests fake it.
export interface GroupingStore {
  taskInputs(repo: string): Promise<TaskInput[]>;
  taskEmbeddings(
    attemptIds: string[],
    model: string,
  ): Promise<Map<string, { text: string; vector: number[] }>>;
  saveTaskEmbeddings(
    model: string,
    rows: { attemptId: string; text: string; vector: number[] }[],
  ): Promise<void>;
  loadTrees(repo: string): Promise<StoredTrees>;
  saveTrees(repo: string, save: SaveTrees): Promise<void>;
}

export const GROUPING_STORE = Symbol('GROUPING_STORE');

const chunks = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

@Injectable()
export class GroupingRepository implements GroupingStore {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async taskInputs(repo: string): Promise<TaskInput[]> {
    const rows = await this.db
      .select({
        attemptId: attempts.id,
        category: attemptAnalyses.category,
        intent: sql<string>`coalesce(${attemptAnalyses.output}->>'intent', '')`,
        prTitle: features.title,
        prBody: sql<string | null>`${features.data}->>'body'`,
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
    return rows;
  }

  async taskEmbeddings(
    attemptIds: string[],
    model: string,
  ): Promise<Map<string, { text: string; vector: number[] }>> {
    const out = new Map<string, { text: string; vector: number[] }>();
    for (const ids of chunks(attemptIds, 500)) {
      const rows = await this.db
        .select({
          id: embeddings.subjectId,
          text: embeddings.text,
          vector: embeddings.embedding,
        })
        .from(embeddings)
        .where(
          and(
            eq(embeddings.subjectType, 'attempt'),
            eq(embeddings.kind, 'task'),
            eq(embeddings.model, model),
            inArray(embeddings.subjectId, ids),
          ),
        );
      for (const r of rows) out.set(r.id, { text: r.text, vector: r.vector });
    }
    return out;
  }

  async saveTaskEmbeddings(
    model: string,
    rows: { attemptId: string; text: string; vector: number[] }[],
  ): Promise<void> {
    for (const part of chunks(rows, 100)) {
      await this.db
        .insert(embeddings)
        .values(
          part.map((r) => ({
            subjectType: 'attempt',
            subjectId: r.attemptId,
            kind: 'task',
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
  }

  async loadTrees(repo: string): Promise<StoredTrees> {
    const nodes = await this.db
      .select()
      .from(groups)
      .where(eq(groups.repo, repo))
      .orderBy(groups.depth, groups.id);
    const members = await this.db
      .select({ groupId: groupMembers.groupId, attemptId: groupMembers.attemptId })
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(eq(groups.repo, repo));
    const membersOf = new Map<string, string[]>();
    for (const m of members) {
      const list = membersOf.get(m.groupId) ?? [];
      list.push(m.attemptId);
      membersOf.set(m.groupId, list);
    }
    const byId = new Map<string, GroupNode>();
    const trees = new Map<string, GroupNode>();
    const names = new Map<string, string | null>();
    // Ordered by depth, so a parent is always built before its children.
    for (const n of nodes) {
      const node: GroupNode = {
        id: n.id,
        parentId: n.parentId,
        centroid: n.centroid,
        members: membersOf.get(n.id) ?? [],
        children: [],
        noFit: n.noFit as string[],
      };
      byId.set(n.id, node);
      names.set(n.id, n.name);
      const parent = n.parentId ? byId.get(n.parentId) : undefined;
      if (parent) parent.children.push(node);
      else trees.set(n.category, node);
    }
    return {
      version: nodes.reduce((v, n) => Math.max(v, n.version), 0),
      trees,
      names,
    };
  }

  // Replaces the repo's tree and classifier in one transaction.
  async saveTrees(repo: string, save: SaveTrees): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Two runs on one repo take turns.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${repo}))`);
      // A node that keeps its id keeps its extraction hash: the hash covers
      // the members, so a changed node no longer matches it anyway.
      const hashes = new Map(
        (
          await tx
            .select({ id: groups.id, hash: groups.extractHash })
            .from(groups)
            .where(eq(groups.repo, repo))
        ).map((g) => [g.id, g.hash]),
      );
      // group_members go with their groups (on delete cascade).
      await tx.delete(groups).where(eq(groups.repo, repo));
      // Parents come before their children, which the parent_id FK needs
      // across chunks.
      for (const part of chunks(save.nodes, 100)) {
        await tx.insert(groups).values(
          part.map((n) => ({
            id: n.id,
            repo,
            category: n.category,
            parentId: n.parentId,
            depth: n.depth,
            centroid: n.centroid,
            members: n.members.length,
            name: n.name,
            noFit: n.noFit,
            extractHash: hashes.get(n.id) ?? null,
            version: save.version,
          })),
        );
      }
      const pairs = save.nodes.flatMap((n) =>
        n.members.map((attemptId) => ({ groupId: n.id, attemptId })),
      );
      for (const part of chunks(pairs, 2000)) {
        await tx.insert(groupMembers).values(part);
      }
      if (save.model) {
        const row = {
          model: save.model.model,
          labels: save.model.labels,
          unsureRate: save.model.unsureRate,
          trainedAt: new Date(),
        };
        await tx
          .insert(categoryModels)
          .values({ repo, ...row })
          .onConflictDoUpdate({ target: categoryModels.repo, set: row });
      }
    });
  }
}
