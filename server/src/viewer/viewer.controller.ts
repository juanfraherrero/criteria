import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { AuthService } from '../auth/auth.service.js';
import {
  authorizeUrl,
  exchangeCode,
  type GithubOAuthConfig,
} from '../auth/github-oauth.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import { publicBase } from '../auth/public-url.js';
import { looksLikeApiToken } from '../auth/tokens.js';
import { ENV, type Env } from '../env/env.js';
import {
  LoginLimiter,
  SESSION_COOKIE,
  type UiSession,
  issueSession,
  verifyPassword,
} from './auth.js';
import {
  devicePage,
  messagePage,
  redirectPage,
  settingsPage,
} from './pages.js';
import { EngineRuns } from './engine.runs.js';
import { page } from './page.js';
import { readCookie, UiSessionGuard } from './ui-session.guard.js';
import {
  type EnginePipeline,
  enginePipelineSchema,
  type EngineRun,
  engineRunSchema,
  type EventsQuery,
  eventsQuerySchema,
  type GithubCallback,
  githubCallbackSchema,
  type GithubStart,
  githubStartSchema,
  type Login,
  loginSchema,
  type RepoQuery,
  repoQuerySchema,
  ownerParam,
  seqParam,
  type SessionsQuery,
  sessionsQuerySchema,
  uuidParam,
} from './viewer.schemas.js';
import { ViewerService } from './viewer.service.js';

const limiter = new LoginLimiter();
const STATE_COOKIE = 'criteria_oauth';

export const PAGE_CSP = (nonce: string) =>
  `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; font-src data:; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;

function sendPage(res: Response, render: (nonce: string) => string): void {
  const nonce = randomBytes(16).toString('base64');
  res
    .set({
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': PAGE_CSP(nonce),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    })
    .send(render(nonce));
}

// The page and its sign-in: GitHub, a personal token, or the master
// password. Off (404) unless UI_SESSION_SECRET is set.
@Controller('ui')
export class ViewerController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly auth: AuthService,
  ) {}

  private secret(): string {
    const secret = this.env.UI_SESSION_SECRET;
    if (!secret) throw new NotFoundException();
    return secret;
  }

  private github(): GithubOAuthConfig | null {
    const { GITHUB_CLIENT_ID: id, GITHUB_CLIENT_SECRET: secret } = this.env;
    if (!id || !secret) return null;
    return {
      clientId: id,
      clientSecret: secret,
      webUrl: this.env.GITHUB_WEB_URL,
      apiUrl: this.env.GITHUB_API_URL,
    };
  }

  private secureCookies(req: Request): boolean {
    return this.env.PUBLIC_URL?.startsWith('https:') ?? req.secure;
  }

  private signIn(
    req: Request,
    res: Response,
    who: UiSession,
    rememberMe = false,
  ): void {
    const { token, maxAge } = issueSession(this.secret(), who, rememberMe);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.secureCookies(req),
      path: '/ui',
      maxAge,
    });
  }

  @Get([
    '',
    'impact',
    'features',
    'features/:code',
    'features/:code/insights',
    'features/:code/attempts',
    'features/:code/replays',
    'features/:code/contributors',
    'features/:code/contributors/traces',
    'traces',
    'traces/:id',
    'traces/:id/turns',
    'traces/:id/conversation',
    'traces/:id/events',
    'insights',
    'insights/attempts',
    'insights/replays',
    'insights/impact',
    'board',
    'compare',
    'compare/:left/:right',
  ])
  index(@Res() res: Response): void {
    this.secret();
    sendPage(res, page);
  }

  // Approving a `criteria login`, and managing the organization: small
  // standalone pages, same CSP.
  @Get('device')
  devicePage(@Res() res: Response): void {
    this.secret();
    sendPage(res, devicePage);
  }

  @Get('settings')
  settingsPage(@Res() res: Response): void {
    this.secret();
    sendPage(res, settingsPage);
  }

  // Which sign-in methods the page should offer.
  @Get('auth/providers')
  providers() {
    this.secret();
    return {
      github: this.github() !== null,
      password: !!this.env.UI_PASSWORD_HASH,
      token: true,
    };
  }

  // `password` is the master password or a personal API token (crt_…).
  @Post('login')
  @HttpCode(204)
  async login(
    @Body({ schema: loginSchema }) body: Login,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.secret();
    const ip = req.ip ?? 'unknown';
    if (limiter.blocked(ip)) {
      throw new HttpException(
        'Too many failed sign-ins: wait 15 minutes',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    let who: UiSession | null = null;
    if (looksLikeApiToken(body.password)) {
      const p = await this.auth.principalForToken(body.password);
      if (p?.userId)
        who = { organizationId: p.organizationId, userId: p.userId };
    } else if (
      this.env.UI_PASSWORD_HASH &&
      (await verifyPassword(body.password, this.env.UI_PASSWORD_HASH))
    ) {
      // The server's administrator opens the oldest organization and can
      // switch to any other one.
      const [first] = await this.auth.repository.organizations();
      if (!first) {
        throw new ConflictException(
          'No organization yet: create one with deploy/setup.sh or node dist/admin.js init',
        );
      }
      who = { organizationId: first.id, userId: null };
    }
    if (!who) {
      limiter.fail(ip);
      throw new UnauthorizedException('Wrong password or token');
    }
    limiter.reset(ip);
    this.signIn(req, res, who, body.rememberMe);
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(SESSION_COOKIE, { path: '/ui' });
  }

  // GitHub sign-in. `next=device&code=…` returns to the device page.
  // Redirects are relative, so the page works under a path prefix too.
  @Get('auth/github')
  githubStart(
    @Query({ schema: githubStartSchema }) q: GithubStart,
    @Req() req: Request,
    @Res() res: Response,
  ): void {
    const gh = this.github();
    if (!gh) throw new NotFoundException('GitHub sign-in is not configured');
    const state = randomBytes(24).toString('base64url');
    const next = q.next === 'device' && q.code ? `device:${q.code}` : '';
    res.cookie(STATE_COOKIE, `${state}.${next}`, {
      httpOnly: true,
      sameSite: 'lax', // it must survive GitHub's redirect back
      secure: this.secureCookies(req),
      path: '/ui/auth/github',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(authorizeUrl(gh, this.callbackUrl(req), state));
  }

  private callbackUrl(req: Request): string {
    return `${publicBase(this.env.PUBLIC_URL, req)}/ui/auth/github/callback`;
  }

  @Get('auth/github/callback')
  async githubCallback(
    @Query({ schema: githubCallbackSchema }) q: GithubCallback,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const gh = this.github();
    if (!gh) throw new NotFoundException('GitHub sign-in is not configured');
    const [state, ...rest] = (readCookie(req, STATE_COOKIE) ?? '').split('.');
    res.clearCookie(STATE_COOKIE, { path: '/ui/auth/github' });
    const fail = (status: number, message: string) =>
      sendPage(res.status(status), (n) =>
        messagePage(n, 'Sign-in failed', message),
      );
    if (!q.code || !state || q.state !== state)
      return fail(
        400,
        'The sign-in link expired or was opened twice. Try again.',
      );
    let result;
    try {
      const identity = await exchangeCode(gh, q.code, this.callbackUrl(req));
      result = await this.auth.signInWithGithub(identity);
    } catch (e) {
      return fail(403, (e as Error).message);
    }
    const [first] = result.organizations;
    if (!first)
      return fail(
        403,
        `Your GitHub account (${result.user.login}) is not in any organization on this server. Ask an owner to add you, or to list your GitHub organization.`,
      );
    this.signIn(
      req,
      res,
      { organizationId: first.id, userId: result.user.id },
      true,
    );
    // A same-site page, not a 302: a SameSite=Strict cookie set during a
    // navigation that started on github.com isn't sent on its redirect.
    const next = rest.join('.');
    const target = next.startsWith('device:')
      ? `../../device?code=${encodeURIComponent(next.slice(7))}`
      : '../../';
    sendPage(res, (n) => redirectPage(n, target));
  }
}

// What the page reads, behind the session cookie.
@Controller('ui/api')
@UseGuards(UiSessionGuard)
export class ViewerApiController {
  constructor(
    private readonly viewer: ViewerService,
    private readonly engine: EngineRuns,
    private readonly auth: AuthService,
  ) {}

  @Get('sessions')
  sessions(
    @Query({ schema: sessionsQuerySchema }) q: SessionsQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    return this.viewer.sessions(p.organizationId, q.limit);
  }

  @Get('sessions/:id')
  session(
    @Param('id', { schema: uuidParam }) id: string,
    @CurrentPrincipal() p: Principal,
  ) {
    return this.viewer.session(p.organizationId, id);
  }

  @Get('sessions/:id/events')
  async events(
    @Param('id', { schema: uuidParam }) id: string,
    @Query({ schema: eventsQuerySchema }) q: EventsQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.viewer.assertSession(p.organizationId, id);
    return this.viewer.events(id, q.after, q.limit);
  }

  @Get('sessions/:id/playback')
  async playback(
    @Param('id', { schema: uuidParam }) id: string,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.viewer.assertSession(p.organizationId, id);
    return this.viewer.playback(id);
  }

  @Get('repos')
  repos(@CurrentPrincipal() p: Principal) {
    return this.viewer.repos(p.organizationId);
  }

  @Get('avatars/:owner')
  async avatar(
    @Param('owner', { schema: ownerParam }) owner: string,
    @Res() res: Response,
    @CurrentPrincipal() p: Principal,
  ) {
    const image = await this.viewer.avatar(p.organizationId, owner);
    if (!image) throw new NotFoundException();
    res
      .set({
        'Content-Type': image.type,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(image.data);
  }

  @Get('features')
  async features(
    @Query({ schema: repoQuerySchema }) q: RepoQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return this.viewer.features(q.repo);
  }

  @Get('insights')
  async insights(
    @Query({ schema: repoQuerySchema }) q: RepoQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return this.viewer.insights(q.repo);
  }

  @Get('groups')
  async groups(
    @Query({ schema: repoQuerySchema }) q: RepoQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return this.viewer.groups(q.repo);
  }

  @Get('engine')
  async engineTrees(
    @Query({ schema: repoQuerySchema }) q: RepoQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return this.viewer.engine(q.repo);
  }

  // Engine actions can incur model charges. Allow one run at a time per
  // repo and action (409 while running).
  @Post('engine/sync')
  @HttpCode(200)
  async engineSync(
    @Body({ schema: engineRunSchema }) b: EngineRun,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, b.repo);
    return this.engine.sync(b.repo);
  }

  @Post('engine/insights')
  @HttpCode(200)
  async engineInsights(
    @Body({ schema: engineRunSchema }) b: EngineRun,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, b.repo);
    return this.engine.runInsights(b.repo);
  }

  @Post('engine/pipeline')
  @HttpCode(200)
  async enginePipeline(
    @Body({ schema: enginePipelineSchema }) b: EnginePipeline,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, b.repo);
    return this.engine.runPipeline(b);
  }

  @Get('impact')
  async impact(
    @Query({ schema: repoQuerySchema }) q: RepoQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return this.viewer.impact(q.repo);
  }

  @Get('impact/summary')
  impactSummary(@CurrentPrincipal() p: Principal) {
    return this.viewer.impactSummary(p.organizationId);
  }

  @Get('replays')
  async replays(
    @Query({ schema: repoQuerySchema }) q: RepoQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return this.viewer.replays(q.repo);
  }

  @Get('events/:installationId/:seq')
  event(
    @Param('installationId', { schema: uuidParam }) installationId: string,
    @Param('seq', { schema: seqParam }) seq: number,
    @CurrentPrincipal() p: Principal,
  ) {
    return this.viewer.event(p.organizationId, installationId, seq);
  }
}
