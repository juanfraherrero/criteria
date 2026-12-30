import { createHash } from 'node:crypto';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { repositories } from './../src/db/schema.js';

// The e2e tests act as one member of one organization, through a personal
// API token, the way `criteria login` leaves a machine. setup-organization.ts
// creates them before each test file.
export const E2E_ORGANIZATION = 'e2e00000-0000-4000-8000-000000000001';
export const E2E_USER = 'e2e00000-0000-4000-8000-000000000002';
export const E2E_TOKEN = 'crt_' + 'e2eOwnerToken'.padEnd(40, '0');

export async function ensureE2eOrganization(url: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(
      `insert into organizations (id, name, slug) values ($1, 'E2E', 'e2e')
       on conflict do nothing`,
      [E2E_ORGANIZATION],
    );
    await client.query(
      `insert into users (id, login) values ($1, 'e2e-owner') on conflict do nothing`,
      [E2E_USER],
    );
    await client.query(
      `insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')
       on conflict do nothing`,
      [E2E_ORGANIZATION, E2E_USER],
    );
    await client.query(
      `insert into api_tokens (user_id, organization_id, name, token_hash, prefix)
       values ($1, $2, 'e2e', $3, $4) on conflict do nothing`,
      [
        E2E_USER,
        E2E_ORGANIZATION,
        createHash('sha256').update(E2E_TOKEN).digest('hex'),
        E2E_TOKEN.slice(0, 10),
      ],
    );
  } finally {
    await client.end();
  }
}

// Tests that insert derived rows directly (not through ingest) register their
// repository first, as ingest would.
export async function claimRepo(
  db: NodePgDatabase,
  repo: string,
  organizationId = E2E_ORGANIZATION,
): Promise<void> {
  await db
    .insert(repositories)
    .values({ fullName: repo, organizationId, source: 'admin' })
    .onConflictDoNothing();
}
