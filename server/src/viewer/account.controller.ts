import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from '../auth/auth.service.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import { publicBase } from '../auth/public-url.js';
import { canManage } from '../auth/rules.js';
import { ENV, type Env } from '../env/env.js';
import {
  type AddMember,
  addMemberSchema,
  deviceCodeParam,
  type DeviceDecision,
  deviceDecisionSchema,
  type NewOrg,
  newOrgSchema,
  type NewToken,
  newTokenSchema,
  type Owners,
  ownersSchema,
  type RepoBody,
  repoBodySchema,
  type RepoQ,
  repoQuery,
  type RoleChange,
  roleSchema,
  type SwitchOrg,
  switchOrgSchema,
} from './account.schemas.js';
import { issueSession, SESSION_COOKIE } from './auth.js';
import { UiSessionGuard } from './ui-session.guard.js';
import { uuidParam } from './viewer.schemas.js';

function requireManager(p: Principal): void {
  if (!canManage(p.role))
    throw new ForbiddenException('Only owners and admins can do this');
}

// The signed-in person, their organizations, `criteria login` approvals and
// the organization's settings (docs/organizations.md).
@Controller('ui/api')
@UseGuards(UiSessionGuard)
export class AccountController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private get repo() {
    return this.auth.repository;
  }

  @Get('me')
  async me(@CurrentPrincipal() p: Principal, @Req() req: Request) {
    const org = await this.repo.organization(p.organizationId);
    const organizations = p.superadmin
      ? (await this.repo.organizations()).map((o) => ({
          id: o.id,
          slug: o.slug,
          name: o.name,
          role: 'owner' as const,
        }))
      : await this.repo.organizationsOf(p.userId!);
    return {
      user: p.login ? { login: p.login } : null,
      superadmin: p.superadmin,
      role: p.role,
      organization: { id: org!.id, slug: org!.slug, name: org!.name },
      organizations,
      serverUrl: publicBase(this.env.PUBLIC_URL, req),
    };
  }

  // Opens another organization the person belongs to (any, for the master password).
  @Post('session/organization')
  @HttpCode(204)
  async switchOrganization(
    @CurrentPrincipal() p: Principal,
    @Body({ schema: switchOrgSchema }) b: SwitchOrg,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const next = await this.auth.uiPrincipal(b.organizationId, p.userId);
    if (!next) throw new NotFoundException('Not a member of that organization');
    const { token, maxAge } = issueSession(this.env.UI_SESSION_SECRET!, {
      organizationId: next.organizationId,
      userId: p.userId,
    });
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.env.PUBLIC_URL?.startsWith('https:') ?? req.secure,
      path: '/ui',
      maxAge,
    });
  }

  // ── `criteria login` ───────────────────────────────────────────────────
  @Get('device/:code')
  async device(@Param('code', { schema: deviceCodeParam }) code: string) {
    const d = await this.auth.describeDevice(code);
    return { userCode: d.userCode, clientName: d.clientName };
  }

  @Post('device/decide')
  @HttpCode(200)
  decide(
    @CurrentPrincipal() p: Principal,
    @Body({ schema: deviceDecisionSchema }) b: DeviceDecision,
  ) {
    return this.auth.decideDevice(p, b.code, b.approve, b.login);
  }

  // ── the organization ───────────────────────────────────────────────────
  @Get('org')
  async organization(@CurrentPrincipal() p: Principal) {
    const org = await this.repo.organization(p.organizationId);
    return {
      id: org!.id,
      slug: org!.slug,
      name: org!.name,
      githubOwners: org!.githubOwners,
      repositories: await this.repo.repositories(p.organizationId),
      members: canManage(p.role)
        ? await this.repo.members(p.organizationId)
        : [],
    };
  }

  @Put('org/github-owners')
  async setOwners(
    @CurrentPrincipal() p: Principal,
    @Body({ schema: ownersSchema }) b: Owners,
  ) {
    requireManager(p);
    const org = await this.auth.setGithubOwners(p.organizationId, b.owners);
    return { githubOwners: org.githubOwners };
  }

  @Post('org/members')
  @HttpCode(200)
  async addMember(
    @CurrentPrincipal() p: Principal,
    @Body({ schema: addMemberSchema }) b: AddMember,
  ) {
    requireManager(p);
    if (b.role === 'owner' && p.role !== 'owner')
      throw new ForbiddenException('Only owners make owners');
    const user = await this.auth.addMember(p.organizationId, b.login, b.role);
    return { userId: user.id, login: user.login, role: b.role };
  }

  @Patch('org/members/:userId')
  @HttpCode(204)
  async changeRole(
    @CurrentPrincipal() p: Principal,
    @Param('userId', { schema: uuidParam }) userId: string,
    @Body({ schema: roleSchema }) b: RoleChange,
  ) {
    requireManager(p);
    await this.auth.changeRole(p, userId, b.role);
  }

  @Delete('org/members/:userId')
  @HttpCode(204)
  async removeMember(
    @CurrentPrincipal() p: Principal,
    @Param('userId', { schema: uuidParam }) userId: string,
  ) {
    requireManager(p);
    await this.auth.removeMember(p, userId);
  }

  @Post('org/repositories')
  @HttpCode(204)
  async addRepository(
    @CurrentPrincipal() p: Principal,
    @Body({ schema: repoBodySchema }) b: RepoBody,
  ) {
    requireManager(p);
    await this.auth.addRepository(p.organizationId, b.repo);
  }

  // Releases the repository; its recorded sessions stay in the organization.
  @Delete('org/repositories')
  @HttpCode(204)
  async removeRepository(
    @CurrentPrincipal() p: Principal,
    @Query({ schema: repoQuery }) q: RepoQ,
  ) {
    requireManager(p);
    if (!(await this.repo.releaseRepository(q.repo, p.organizationId)))
      throw new NotFoundException('Not a repository of this organization');
  }

  // Members see their own tokens; owners and admins everyone's.
  @Get('org/tokens')
  tokens(@CurrentPrincipal() p: Principal) {
    if (canManage(p.role)) return this.repo.tokens(p.organizationId);
    return p.userId ? this.repo.tokens(p.organizationId, p.userId) : [];
  }

  @Post('org/tokens')
  @HttpCode(200)
  async createToken(
    @CurrentPrincipal() p: Principal,
    @Body({ schema: newTokenSchema }) b: NewToken,
  ) {
    let userId = p.userId;
    if (b.login && b.login.toLowerCase() !== p.login?.toLowerCase()) {
      requireManager(p);
      const user = await this.repo.userByLogin(b.login);
      if (!user || !(await this.repo.roleOf(p.organizationId, user.id)))
        throw new NotFoundException(
          `${b.login} is not a member: add them first`,
        );
      userId = user.id;
    }
    if (!userId)
      throw new ForbiddenException(
        'The master password has no user: name a member to create a token for',
      );
    const { id, token } = await this.auth.issueToken(
      userId,
      p.organizationId,
      b.name,
    );
    return { id, token };
  }

  @Delete('org/tokens/:id')
  @HttpCode(204)
  revokeToken(
    @CurrentPrincipal() p: Principal,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.auth.revokeToken(p, id);
  }

  // Only the master password creates organizations from the UI; the admin
  // CLI (dist/admin.js) does it on the server.
  @Post('organizations')
  @HttpCode(200)
  async createOrganization(
    @CurrentPrincipal() p: Principal,
    @Body({ schema: newOrgSchema }) b: NewOrg,
  ) {
    if (!p.superadmin)
      throw new ForbiddenException(
        'Only the server administrator creates organizations',
      );
    const org = await this.auth.createOrganization(b);
    return { id: org.id, slug: org.slug, name: org.name };
  }
}
