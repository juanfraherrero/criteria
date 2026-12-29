import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DEFAULT_ORGANIZATION } from './../src/auth/principal.js';
import { repositories } from './../src/db/schema.js';

// Tests that insert derived rows directly (not through ingest) register their
// repository first, as ingest would: in the default organization, which the
// legacy INGEST_TOKEN and the master password open.
export async function claimRepo(
  db: NodePgDatabase,
  repo: string,
  organizationId = DEFAULT_ORGANIZATION,
): Promise<void> {
  await db
    .insert(repositories)
    .values({ fullName: repo, organizationId, source: 'admin' })
    .onConflictDoNothing();
}
