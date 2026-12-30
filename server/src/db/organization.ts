import { sql, type SQL } from 'drizzle-orm';

// The organization that owns a repository (repositories.full_name), for the
// derived rows written about it. Every endpoint that writes them checked the
// caller's access to the repository first (AuthService.assertRepo), so it is
// claimed; an unclaimed one leaves null and the insert fails, never a guess.
export function orgOfRepo(repo: string): SQL<string> {
  return sql<string>`(select organization_id from repositories where full_name = ${repo})`;
}
