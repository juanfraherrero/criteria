// Pure rules of the organization model (docs/organizations.md), kept apart
// so they're tested without a database.

export type Role = 'owner' | 'admin' | 'member';
export const ROLES: readonly Role[] = ['owner', 'admin', 'member'];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as string[]).includes(value);
}

// Owners and admins manage people, tokens and repositories.
export function canManage(role: Role): boolean {
  return role === 'owner' || role === 'admin';
}

export function ownerOf(repo: string): string {
  return repo.split('/')[0].toLowerCase();
}

export interface OrgOwners {
  id: string;
  githubOwners: string[];
}

// Which organization a repository nobody owns yet goes to, when a member of
// `org` records a session in it:
// - `org` lists the repository's GitHub owner: `org`.
// - another organization lists it: that one claims it later, not `org`.
// - nobody lists it and `org` lists no owners (it takes any repository): `org`.
// - otherwise nobody: the events are kept, the repository stays unclaimed.
export function claimant(
  repo: string,
  org: OrgOwners,
  all: OrgOwners[],
): string | null {
  const owner = ownerOf(repo);
  const lists = (o: OrgOwners) =>
    o.githubOwners.some((g) => g.toLowerCase() === owner);
  if (lists(org)) return org.id;
  if (all.some((o) => o.id !== org.id && lists(o))) return null;
  return org.githubOwners.length === 0 ? org.id : null;
}

// Organizations a GitHub account joins on sign-in: those listing its own
// login or one of its GitHub organizations as an owner.
export function autoJoin(githubLogins: string[], orgs: OrgOwners[]): string[] {
  const mine = new Set(githubLogins.map((l) => l.toLowerCase()));
  return orgs
    .filter((o) => o.githubOwners.some((g) => mine.has(g.toLowerCase())))
    .map((o) => o.id);
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'org'
  );
}

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
export const GITHUB_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
