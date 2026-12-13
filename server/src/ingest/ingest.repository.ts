import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { events, installations, sessionRefs, sessions } from '../db/schema.js';

export const DEFAULT_WORKSPACE = '00000000-0000-0000-0000-000000000000';

export type InstallationRow = typeof installations.$inferInsert;
export type SessionRow = typeof sessions.$inferInsert;
export type EventRow = typeof events.$inferInsert;
export type RefRow = typeof sessionRefs.$inferInsert;

@Injectable()
export class IngestRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  // One transaction: the installation and sessions an event needs exist before
  // it, and a batch lands whole or not at all. Everything is insert-only and
  // idempotent, as the writer role allows. Returns how many events were new.
  async append(
    installation: InstallationRow,
    newSessions: SessionRow[],
    rows: EventRow[],
    refs: RefRow[] = [],
  ): Promise<number> {
    return this.db.transaction(async (tx) => {
      await tx.insert(installations).values(installation).onConflictDoNothing();
      if (newSessions.length)
        await tx.insert(sessions).values(newSessions).onConflictDoNothing();
      if (!rows.length) return 0;
      const inserted = await tx
        .insert(events)
        .values(rows)
        .onConflictDoNothing()
        .returning({ seq: events.seq });
      if (refs.length)
        await tx.insert(sessionRefs).values(refs).onConflictDoNothing();
      return inserted.length;
    });
  }
}
