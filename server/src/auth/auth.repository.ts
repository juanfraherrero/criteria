import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  apiTokens,
  deviceCodes,
  installations,
  memberships,
  organizations,
  repositories,
  users,
} from '../db/schema.js';
import { isRole, type Role } from './rules.js';

export type Organization = typeof organizations.$inferSelect;
export type User = typeof users.$inferSelect;

export interface TokenOwner {
  tokenId: string;
  userId: string;
  login: string;
  organizationId: string;
  organizationSlug: string;
  role: Role;
  lastUsedAt: Date | null;
}

export interface Member {
  userId: string;
  login: string;
  name: string | null;
  role: Role;
  createdAt: Date;
}

export interface TokenView {
  id: string;
  name: string;
  prefix: string;
  login: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

const role = (r: string): Role => (isRole(r) ? r : 'member');

// Organizations, people, tokens, repositories and device codes: the rows
// behind who may read and write what (docs/organizations.md).
@Injectable()
export class AuthRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  // ── organizations ──────────────────────────────────────────────────────
  async organizations(): Promise<Organization[]> {
    return this.db
      .select()
      .from(organizations)
      .orderBy(asc(organizations.createdAt));
  }

  async organization(idOrSlug: string): Promise<Organization | null> {
    const byId = /^[0-9a-f-]{36}$/i.test(idOrSlug);
    const [row] = await this.db
      .select()
      .from(organizations)
      .where(
        byId
          ? eq(organizations.id, idOrSlug)
          : eq(organizations.slug, idOrSlug),
      );
    return row ?? null;
  }

  async createOrganization(o: {
    name: string;
    slug: string;
    githubOwners: string[];
  }): Promise<Organization> {
    const [row] = await this.db
      .insert(organizations)
      .values({ id: crypto.randomUUID(), ...o })
      .returning();
    return row;
  }

  async updateOrganization(
    id: string,
    set: { name?: string; githubOwners?: string[] },
  ): Promise<Organization | null> {
    const [row] = await this.db
      .update(organizations)
      .set(set)
      .where(eq(organizations.id, id))
      .returning();
    return row ?? null;
  }

  // ── users and memberships ──────────────────────────────────────────────
  async userByLogin(login: string): Promise<User | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.login}) = lower(${login})`);
    return row ?? null;
  }

  async userById(id: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id));
    return row ?? null;
  }

  async userByGithubId(githubId: number): Promise<User | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.githubId, githubId));
    return row ?? null;
  }

  async createUser(u: {
    login: string;
    name?: string | null;
    email?: string | null;
    githubId?: number | null;
  }): Promise<User> {
    const [row] = await this.db.insert(users).values(u).returning();
    return row;
  }

  async updateUser(
    id: string,
    set: { name?: string | null; email?: string | null; githubId?: number },
  ): Promise<void> {
    await this.db.update(users).set(set).where(eq(users.id, id));
  }

  async setUserDisabled(id: string, disabled: boolean): Promise<void> {
    await this.db
      .update(users)
      .set({ disabledAt: disabled ? new Date() : null })
      .where(eq(users.id, id));
  }

  // The user's role in an organization, if they're an active member.
  async roleOf(organizationId: string, userId: string): Promise<Role | null> {
    const [row] = await this.db
      .select({ role: memberships.role })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, userId),
          isNull(users.disabledAt),
        ),
      );
    return row ? role(row.role) : null;
  }

  async organizationsOf(
    userId: string,
  ): Promise<{ id: string; slug: string; name: string; role: Role }[]> {
    const rows = await this.db
      .select({
        id: organizations.id,
        slug: organizations.slug,
        name: organizations.name,
        role: memberships.role,
      })
      .from(memberships)
      .innerJoin(
        organizations,
        eq(organizations.id, memberships.organizationId),
      )
      .where(eq(memberships.userId, userId))
      .orderBy(asc(memberships.createdAt));
    return rows.map((r) => ({ ...r, role: role(r.role) }));
  }

  // Adds the member, or changes their role when they already are one.
  async setMembership(
    organizationId: string,
    userId: string,
    r: Role,
  ): Promise<void> {
    await this.db
      .insert(memberships)
      .values({ organizationId, userId, role: r })
      .onConflictDoUpdate({
        target: [memberships.organizationId, memberships.userId],
        set: { role: r },
      });
  }

  // Joins without changing the role of someone who already is a member.
  async joinIfAbsent(organizationId: string, userId: string): Promise<void> {
    await this.db
      .insert(memberships)
      .values({ organizationId, userId, role: 'member' })
      .onConflictDoNothing();
  }

  // Removing a member also revokes their tokens in that organization.
  async removeMembership(organizationId: string, userId: string) {
    return this.db.transaction(async (tx) => {
      await tx
        .update(apiTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(apiTokens.organizationId, organizationId),
            eq(apiTokens.userId, userId),
            isNull(apiTokens.revokedAt),
          ),
        );
      const removed = await tx
        .delete(memberships)
        .where(
          and(
            eq(memberships.organizationId, organizationId),
            eq(memberships.userId, userId),
          ),
        )
        .returning({ userId: memberships.userId });
      return removed.length > 0;
    });
  }

  async members(organizationId: string): Promise<Member[]> {
    const rows = await this.db
      .select({
        userId: users.id,
        login: users.login,
        name: users.name,
        role: memberships.role,
        createdAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.organizationId, organizationId))
      .orderBy(asc(users.login));
    return rows.map((r) => ({ ...r, role: role(r.role) }));
  }

  async countOwners(organizationId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.role, 'owner'),
        ),
      );
    return row?.n ?? 0;
  }

  // ── API tokens ─────────────────────────────────────────────────────────
  async insertToken(t: {
    userId: string;
    organizationId: string;
    name: string;
    tokenHash: string;
    prefix: string;
    expiresAt?: Date | null;
  }): Promise<string> {
    const [row] = await this.db
      .insert(apiTokens)
      .values(t)
      .returning({ id: apiTokens.id });
    return row.id;
  }

  // A token counts only while it's unrevoked, unexpired, its user is enabled
  // and still a member of the token's organization.
  async tokenOwner(tokenHash: string): Promise<TokenOwner | null> {
    const [row] = await this.db
      .select({
        tokenId: apiTokens.id,
        userId: users.id,
        login: users.login,
        organizationId: organizations.id,
        organizationSlug: organizations.slug,
        role: memberships.role,
        lastUsedAt: apiTokens.lastUsedAt,
      })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .innerJoin(organizations, eq(organizations.id, apiTokens.organizationId))
      .innerJoin(
        memberships,
        and(
          eq(memberships.organizationId, apiTokens.organizationId),
          eq(memberships.userId, apiTokens.userId),
        ),
      )
      .where(
        and(
          eq(apiTokens.tokenHash, tokenHash),
          isNull(apiTokens.revokedAt),
          isNull(users.disabledAt),
          or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, sql`now()`)),
        ),
      );
    return row ? { ...row, role: role(row.role) } : null;
  }

  async touchToken(id: string): Promise<void> {
    await this.db
      .update(apiTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiTokens.id, id));
  }

  async tokens(organizationId: string, userId?: string): Promise<TokenView[]> {
    return this.db
      .select({
        id: apiTokens.id,
        name: apiTokens.name,
        prefix: apiTokens.prefix,
        login: users.login,
        createdAt: apiTokens.createdAt,
        lastUsedAt: apiTokens.lastUsedAt,
        expiresAt: apiTokens.expiresAt,
        revokedAt: apiTokens.revokedAt,
      })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .where(
        and(
          eq(apiTokens.organizationId, organizationId),
          userId ? eq(apiTokens.userId, userId) : undefined,
        ),
      )
      .orderBy(asc(apiTokens.createdAt));
  }

  async tokenById(
    id: string,
  ): Promise<{ userId: string; organizationId: string } | null> {
    const [row] = await this.db
      .select({
        userId: apiTokens.userId,
        organizationId: apiTokens.organizationId,
      })
      .from(apiTokens)
      .where(eq(apiTokens.id, id));
    return row ?? null;
  }

  async revokeToken(id: string): Promise<boolean> {
    const rows = await this.db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, id), isNull(apiTokens.revokedAt)))
      .returning({ id: apiTokens.id });
    return rows.length > 0;
  }

  // ── repositories ───────────────────────────────────────────────────────
  async repositoryOwner(fullName: string): Promise<string | null> {
    const [row] = await this.db
      .select({ organizationId: repositories.organizationId })
      .from(repositories)
      .where(eq(repositories.fullName, fullName));
    return row?.organizationId ?? null;
  }

  async repositories(organizationId: string) {
    return this.db
      .select({
        fullName: repositories.fullName,
        source: repositories.source,
        createdAt: repositories.createdAt,
      })
      .from(repositories)
      .where(eq(repositories.organizationId, organizationId))
      .orderBy(asc(repositories.fullName));
  }

  // First claim wins: returns the organization that owns it afterwards.
  async claimRepository(
    fullName: string,
    organizationId: string,
    source: 'ingest' | 'admin',
  ): Promise<string> {
    await this.db
      .insert(repositories)
      .values({ fullName, organizationId, source })
      .onConflictDoNothing();
    return (await this.repositoryOwner(fullName))!;
  }

  async releaseRepository(
    fullName: string,
    organizationId: string,
  ): Promise<boolean> {
    const rows = await this.db
      .delete(repositories)
      .where(
        and(
          eq(repositories.fullName, fullName),
          eq(repositories.organizationId, organizationId),
        ),
      )
      .returning({ id: repositories.id });
    return rows.length > 0;
  }

  // ── installations ──────────────────────────────────────────────────────
  async installationOrganization(id: string): Promise<string | null> {
    const [row] = await this.db
      .select({ organizationId: installations.organizationId })
      .from(installations)
      .where(eq(installations.id, id));
    return row?.organizationId ?? null;
  }

  // ── device codes ───────────────────────────────────────────────────────
  async insertDeviceCode(d: {
    deviceCodeHash: string;
    userCode: string;
    clientName: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.db.insert(deviceCodes).values(d);
  }

  async deviceByUserCode(userCode: string) {
    const [row] = await this.db
      .select()
      .from(deviceCodes)
      .where(eq(deviceCodes.userCode, userCode));
    return row ?? null;
  }

  async deviceByHash(deviceCodeHash: string) {
    const [row] = await this.db
      .select()
      .from(deviceCodes)
      .where(eq(deviceCodes.deviceCodeHash, deviceCodeHash));
    return row ?? null;
  }

  async decideDevice(
    id: string,
    decision: 'approved' | 'denied',
    userId: string,
    organizationId: string,
  ): Promise<boolean> {
    const rows = await this.db
      .update(deviceCodes)
      .set({ status: decision, userId, organizationId })
      .where(
        and(
          eq(deviceCodes.id, id),
          eq(deviceCodes.status, 'pending'),
          gt(deviceCodes.expiresAt, sql`now()`),
        ),
      )
      .returning({ id: deviceCodes.id });
    return rows.length > 0;
  }

  // Moves an approved code to used exactly once: two polls can't both get a token.
  async consumeDevice(id: string) {
    const [row] = await this.db
      .update(deviceCodes)
      .set({ status: 'used' })
      .where(and(eq(deviceCodes.id, id), eq(deviceCodes.status, 'approved')))
      .returning({
        userId: deviceCodes.userId,
        organizationId: deviceCodes.organizationId,
        clientName: deviceCodes.clientName,
      });
    return row ?? null;
  }

  // Old codes are useless; drop them now and then.
  async pruneDeviceCodes(): Promise<void> {
    await this.db
      .delete(deviceCodes)
      .where(sql`${deviceCodes.expiresAt} < now() - interval '1 day'`);
  }
}
