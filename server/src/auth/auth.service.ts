import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { ENV, type Env } from '../env/env.js';
import {
  AuthRepository,
  type Organization,
  type User,
} from './auth.repository.js';
import { DEFAULT_ORGANIZATION, type Principal } from './principal.js';
import {
  autoJoin,
  canManage,
  claimant,
  GITHUB_OWNER_RE,
  LOGIN_RE,
  type Role,
  SLUG_RE,
  slugify,
} from './rules.js';
import {
  displayPrefix,
  hashSecret,
  looksLikeApiToken,
  newApiToken,
  newDeviceCode,
  newUserCode,
  normalizeUserCode,
} from './tokens.js';

const DEVICE_TTL_MS = 10 * 60 * 1000;
const DEVICE_POLL_INTERVAL_S = 3;
const TOUCH_EVERY_MS = 5 * 60 * 1000;
const ORGS_CACHE_MS = 30 * 1000;

const sha = (v: string) => createHash('sha256').update(v, 'utf8').digest();

export type DevicePoll =
  | { status: 'pending' | 'denied' | 'expired' }
  | {
      status: 'approved';
      token: string;
      organization: { slug: string; name: string };
      user: { login: string };
    };

export interface GithubIdentity {
  id: number;
  login: string;
  name: string | null;
  email: string | null;
  orgs: string[]; // logins of the GitHub organizations the account is in
}

// Who may do what: bearer tokens, repository ownership, `criteria login`'s
// device codes, GitHub sign-in. docs/organizations.md.
@Injectable()
export class AuthService {
  private readonly legacy: Buffer | null;
  private orgsCache: { at: number; orgs: Organization[] } | null = null;

  constructor(
    private readonly repo: AuthRepository,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.legacy = env.INGEST_TOKEN ? sha(env.INGEST_TOKEN) : null;
  }

  // ── bearer tokens ──────────────────────────────────────────────────────

  // The principal behind an `Authorization: Bearer` value, or null.
  async principalForToken(token: string): Promise<Principal | null> {
    if (looksLikeApiToken(token)) {
      const owner = await this.repo.tokenOwner(hashSecret(token));
      if (!owner) return null;
      if (
        !owner.lastUsedAt ||
        Date.now() - owner.lastUsedAt.getTime() > TOUCH_EVERY_MS
      ) {
        void this.repo.touchToken(owner.tokenId).catch(() => undefined);
      }
      return {
        organizationId: owner.organizationId,
        organizationSlug: owner.organizationSlug,
        userId: owner.userId,
        login: owner.login,
        role: owner.role,
        via: 'token',
        superadmin: false,
        tokenId: owner.tokenId,
      };
    }
    // The shared token from before organizations: the default organization.
    if (this.legacy && timingSafeEqual(sha(token), this.legacy)) {
      return {
        organizationId: DEFAULT_ORGANIZATION,
        organizationSlug: 'default',
        userId: null,
        login: null,
        role: 'owner',
        via: 'legacy-token',
        superadmin: false,
      };
    }
    return null;
  }

  async issueToken(
    userId: string,
    organizationId: string,
    name: string,
    expiresAt: Date | null = null,
  ): Promise<{ id: string; token: string }> {
    const token = newApiToken();
    const id = await this.repo.insertToken({
      userId,
      organizationId,
      name: name.slice(0, 100) || 'token',
      tokenHash: hashSecret(token),
      prefix: displayPrefix(token),
      expiresAt,
    });
    return { id, token };
  }

  // A member revokes their own tokens; owners and admins any in their organization.
  async revokeToken(p: Principal, id: string): Promise<void> {
    const t = await this.repo.tokenById(id);
    if (!t || t.organizationId !== p.organizationId)
      throw new NotFoundException('Token not found');
    if (t.userId !== p.userId && !canManage(p.role))
      throw new ForbiddenException(
        'Only owners and admins revoke others’ tokens',
      );
    await this.repo.revokeToken(id);
  }

  // ── repositories ───────────────────────────────────────────────────────

  private async allOrganizations(): Promise<Organization[]> {
    if (this.orgsCache && Date.now() - this.orgsCache.at < ORGS_CACHE_MS)
      return this.orgsCache.orgs;
    const orgs = await this.repo.organizations();
    this.orgsCache = { at: Date.now(), orgs };
    return orgs;
  }

  forgetOrganizations(): void {
    this.orgsCache = null;
  }

  // Called at ingest with every repository a batch mentions: claims the
  // unowned ones the rules give to this organization.
  async claimSeen(organizationId: string, repos: string[]): Promise<void> {
    const unique = [...new Set(repos)];
    if (!unique.length) return;
    const all = await this.allOrganizations();
    const org = all.find((o) => o.id === organizationId);
    if (!org) return;
    for (const full of unique) {
      if (await this.repo.repositoryOwner(full)) continue;
      if (claimant(full, org, all) === org.id)
        await this.repo.claimRepository(full, org.id, 'ingest');
    }
  }

  // Throws 404 (not 403: whether another organization has it is not the
  // caller's business) unless the repository belongs to the caller's organization.
  async assertRepo(p: Principal, repo: string): Promise<void> {
    const owner = await this.repo.repositoryOwner(repo);
    if (owner !== p.organizationId)
      throw new NotFoundException(
        `${repo} is not a repository of organization ${p.organizationSlug}`,
      );
  }

  async canUseRepo(p: Principal, repo: string): Promise<boolean> {
    return (await this.repo.repositoryOwner(repo)) === p.organizationId;
  }

  async repositoryNames(organizationId: string): Promise<string[]> {
    return (await this.repo.repositories(organizationId)).map(
      (r) => r.fullName,
    );
  }

  async addRepository(organizationId: string, repo: string): Promise<void> {
    const owner = await this.repo.claimRepository(
      repo,
      organizationId,
      'admin',
    );
    if (owner !== organizationId)
      throw new ConflictException(`${repo} belongs to another organization`);
  }

  // ── organizations and people ───────────────────────────────────────────

  async createOrganization(input: {
    name: string;
    slug?: string;
    githubOwners?: string[];
  }): Promise<Organization> {
    const slug = input.slug ?? slugify(input.name);
    if (!SLUG_RE.test(slug))
      throw new BadRequestException(
        'slug: lower-case letters, digits and dashes, up to 40',
      );
    const githubOwners = this.cleanOwners(input.githubOwners ?? []);
    if (await this.repo.organization(slug))
      throw new ConflictException(`organization ${slug} already exists`);
    const org = await this.repo.createOrganization({
      name: input.name,
      slug,
      githubOwners,
    });
    this.forgetOrganizations();
    return org;
  }

  async setGithubOwners(
    organizationId: string,
    owners: string[],
  ): Promise<Organization> {
    const org = await this.repo.updateOrganization(organizationId, {
      githubOwners: this.cleanOwners(owners),
    });
    if (!org) throw new NotFoundException('Organization not found');
    this.forgetOrganizations();
    return org;
  }

  private cleanOwners(owners: string[]): string[] {
    const out = [...new Set(owners.map((o) => o.trim().toLowerCase()))].filter(
      Boolean,
    );
    for (const o of out)
      if (!GITHUB_OWNER_RE.test(o))
        throw new BadRequestException(`${o} is not a GitHub owner name`);
    return out;
  }

  // Finds the user by login, or creates them (logins are GitHub logins when
  // people sign in with GitHub, so an admin can add someone before they do).
  async ensureUser(login: string, name?: string | null): Promise<User> {
    if (!LOGIN_RE.test(login))
      throw new BadRequestException(
        'login: letters, digits and dashes, up to 39 (a GitHub login)',
      );
    return (
      (await this.repo.userByLogin(login)) ??
      (await this.repo.createUser({ login, name: name ?? null }))
    );
  }

  async addMember(
    organizationId: string,
    login: string,
    role: Role,
  ): Promise<User> {
    const user = await this.ensureUser(login);
    await this.repo.setMembership(organizationId, user.id, role);
    return user;
  }

  async removeMember(p: Principal, userId: string): Promise<void> {
    const current = await this.repo.roleOf(p.organizationId, userId);
    if (!current) throw new NotFoundException('Not a member');
    if (
      current === 'owner' &&
      (await this.repo.countOwners(p.organizationId)) < 2
    )
      throw new ConflictException('An organization keeps at least one owner');
    await this.repo.removeMembership(p.organizationId, userId);
  }

  async changeRole(p: Principal, userId: string, role: Role): Promise<void> {
    const current = await this.repo.roleOf(p.organizationId, userId);
    if (!current) throw new NotFoundException('Not a member');
    if (role === 'owner' && p.role !== 'owner')
      throw new ForbiddenException('Only owners make owners');
    if (
      current === 'owner' &&
      role !== 'owner' &&
      (await this.repo.countOwners(p.organizationId)) < 2
    )
      throw new ConflictException('An organization keeps at least one owner');
    await this.repo.setMembership(p.organizationId, userId, role);
  }

  // GitHub sign-in: the user (found by GitHub id, then login; else created)
  // joins every organization that lists their login or one of their GitHub
  // organizations. Returns the user and the organizations they're in now.
  async signInWithGithub(gh: GithubIdentity) {
    let user = await this.repo.userByGithubId(gh.id);
    if (!user) {
      const byLogin = await this.repo.userByLogin(gh.login);
      if (byLogin && byLogin.githubId === null) {
        await this.repo.updateUser(byLogin.id, {
          githubId: gh.id,
          name: byLogin.name ?? gh.name,
          email: byLogin.email ?? gh.email,
        });
        user = { ...byLogin, githubId: gh.id };
      } else if (byLogin) {
        // The login moved to another GitHub account: never merge two accounts.
        throw new ConflictException(
          `the login ${gh.login} belongs to another GitHub account here`,
        );
      } else {
        user = await this.repo.createUser({
          login: gh.login,
          name: gh.name,
          email: gh.email,
          githubId: gh.id,
        });
      }
    }
    if (user.disabledAt) throw new ForbiddenException('This user is disabled');
    const join = autoJoin(
      [gh.login, ...gh.orgs],
      await this.repo.organizations(),
    );
    for (const orgId of join) await this.repo.joinIfAbsent(orgId, user.id);
    return { user, organizations: await this.repo.organizationsOf(user.id) };
  }

  // ── `criteria login`: device codes ─────────────────────────────────────

  async startDevice(clientName: string, verificationBase: string) {
    void this.repo.pruneDeviceCodes().catch(() => undefined);
    const deviceCode = newDeviceCode();
    let userCode = newUserCode();
    for (let i = 0; i < 5; i++) {
      try {
        await this.repo.insertDeviceCode({
          deviceCodeHash: hashSecret(deviceCode),
          userCode,
          clientName: clientName.slice(0, 100) || 'device',
          expiresAt: new Date(Date.now() + DEVICE_TTL_MS),
        });
        break;
      } catch (e) {
        if (i === 4) throw e;
        userCode = newUserCode(); // a code still in use: try another
      }
    }
    const uri = `${verificationBase}/ui/device`;
    return {
      deviceCode,
      userCode,
      verificationUri: uri,
      verificationUriComplete: `${uri}?code=${userCode}`,
      expiresIn: DEVICE_TTL_MS / 1000,
      interval: DEVICE_POLL_INTERVAL_S,
    };
  }

  async describeDevice(code: string) {
    const userCode = normalizeUserCode(code);
    const d = userCode ? await this.repo.deviceByUserCode(userCode) : null;
    if (!d || d.status !== 'pending' || d.expiresAt.getTime() < Date.now())
      throw new NotFoundException('That code is unknown, used or expired');
    return { userCode: d.userCode, clientName: d.clientName, id: d.id };
  }

  // A signed-in member approves (or denies) a device for themselves in their
  // current organization. The master password has no user, so it names one.
  async decideDevice(
    p: Principal,
    code: string,
    approve: boolean,
    forLogin?: string,
  ): Promise<{ clientName: string; login: string }> {
    const d = await this.describeDevice(code);
    let userId = p.userId;
    let login = p.login;
    if (!userId) {
      if (!p.superadmin || !forLogin)
        throw new BadRequestException('Say which user this device belongs to');
      const user = await this.ensureUser(forLogin);
      await this.repo.joinIfAbsent(p.organizationId, user.id);
      userId = user.id;
      login = user.login;
    }
    const ok = await this.repo.decideDevice(
      d.id,
      approve ? 'approved' : 'denied',
      userId,
      p.organizationId,
    );
    if (!ok)
      throw new NotFoundException('That code is unknown, used or expired');
    return { clientName: d.clientName, login: login! };
  }

  async pollDevice(deviceCode: string): Promise<DevicePoll> {
    const d = await this.repo.deviceByHash(hashSecret(deviceCode));
    if (!d) throw new NotFoundException('Unknown device code');
    if (d.status === 'denied') return { status: 'denied' };
    if (d.status === 'used') return { status: 'expired' };
    if (d.status === 'pending')
      return {
        status: d.expiresAt.getTime() < Date.now() ? 'expired' : 'pending',
      };
    const used = await this.repo.consumeDevice(d.id);
    if (!used?.userId || !used.organizationId) return { status: 'expired' };
    const org = await this.repo.organization(used.organizationId);
    const role = await this.repo.roleOf(used.organizationId, used.userId);
    if (!org || !role) return { status: 'denied' };
    const { token } = await this.issueToken(
      used.userId,
      used.organizationId,
      used.clientName,
    );
    const user = await this.repo.tokenOwner(hashSecret(token));
    return {
      status: 'approved',
      token,
      organization: { slug: org.slug, name: org.name },
      user: { login: user?.login ?? '' },
    };
  }

  // ── for the UI session ─────────────────────────────────────────────────

  async uiPrincipal(
    organizationId: string,
    userId: string | null,
  ): Promise<Principal | null> {
    const org = await this.repo.organization(organizationId);
    if (!org) return null;
    if (!userId)
      return {
        organizationId: org.id,
        organizationSlug: org.slug,
        userId: null,
        login: null,
        role: 'owner',
        via: 'ui',
        superadmin: true,
      };
    const role = await this.repo.roleOf(org.id, userId);
    if (!role) return null;
    const u = await this.repo.userById(userId);
    return {
      organizationId: org.id,
      organizationSlug: org.slug,
      userId,
      login: u?.login ?? null,
      role,
      via: 'ui',
      superadmin: false,
    };
  }

  get repository(): AuthRepository {
    return this.repo;
  }

  get publicUrl(): string | undefined {
    return this.env.PUBLIC_URL;
  }
}
