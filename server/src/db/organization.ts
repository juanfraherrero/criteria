import { sql, type SQL } from 'drizzle-orm';
import { DEFAULT_ORGANIZATION } from '../auth/principal.js';

// The organization that owns a repository (repositories.full_name), for the
// derived rows written about it. Every endpoint that writes them checked the
// caller's access to the repository first, so it is claimed; the default
// organization is only a fallback for rows written by tests and old scripts.
export function orgOfRepo(repo: string): SQL<string> {
  return sql<string>`coalesce((select organization_id from repositories where full_name = ${repo}), ${DEFAULT_ORGANIZATION}::uuid)`;
}
