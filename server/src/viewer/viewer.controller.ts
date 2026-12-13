import {
  Body,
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
import { ENV, type Env } from '../env/env.js';
import {
  LoginLimiter,
  SESSION_COOKIE,
  issueSession,
  verifyPassword,
} from './auth.js';
import { EngineRuns } from './engine.runs.js';
import { page } from './page.js';
import { UiSessionGuard } from './ui-session.guard.js';
import {
  type EnginePipeline,
  enginePipelineSchema,
  type EngineRun,
  engineRunSchema,
  type EventsQuery,
  eventsQuerySchema,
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

// The page and its sign-in. Off (404) unless UI_PASSWORD_HASH and
// UI_SESSION_SECRET are set.
@Controller('ui')
export class ViewerController {
  constructor(@Inject(ENV) private readonly env: Env) {}

  private enabled(): { hash: string; secret: string } {
    const { UI_PASSWORD_HASH: hash, UI_SESSION_SECRET: secret } = this.env;
    if (!hash || !secret) throw new NotFoundException();
    return { hash, secret };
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
    this.enabled();
    const nonce = randomBytes(16).toString('base64');
    res
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; font-src data:; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
      })
      .send(page(nonce));
  }

  @Post('login')
  @HttpCode(204)
  async login(
    @Body({ schema: loginSchema }) body: Login,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { hash, secret } = this.enabled();
    const ip = req.ip ?? 'unknown';
    if (limiter.blocked(ip)) {
      throw new HttpException(
        'Too many failed sign-ins: wait 15 minutes',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (!(await verifyPassword(body.password, hash))) {
      limiter.fail(ip);
      throw new UnauthorizedException('Wrong password');
    }
    limiter.reset(ip);
    const { token, maxAge } = issueSession(secret, body.rememberMe);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/ui',
      maxAge,
    });
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(SESSION_COOKIE, { path: '/ui' });
  }
}

// What the page reads, behind the session cookie.
@Controller('ui/api')
@UseGuards(UiSessionGuard)
export class ViewerApiController {
  constructor(
    private readonly viewer: ViewerService,
    private readonly engine: EngineRuns,
  ) {}

  @Get('sessions')
  sessions(@Query({ schema: sessionsQuerySchema }) q: SessionsQuery) {
    return this.viewer.sessions(q.limit);
  }

  @Get('sessions/:id')
  session(@Param('id', { schema: uuidParam }) id: string) {
    return this.viewer.session(id);
  }

  @Get('sessions/:id/events')
  events(
    @Param('id', { schema: uuidParam }) id: string,
    @Query({ schema: eventsQuerySchema }) q: EventsQuery,
  ) {
    return this.viewer.events(id, q.after, q.limit);
  }

  @Get('sessions/:id/playback')
  playback(@Param('id', { schema: uuidParam }) id: string) {
    return this.viewer.playback(id);
  }

  @Get('repos')
  repos() {
    return this.viewer.repos();
  }

  @Get('avatars/:owner')
  async avatar(
    @Param('owner', { schema: ownerParam }) owner: string,
    @Res() res: Response,
  ) {
    const image = await this.viewer.avatar(owner);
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
  features(@Query({ schema: repoQuerySchema }) q: RepoQuery) {
    return this.viewer.features(q.repo);
  }

  @Get('insights')
  insights(@Query({ schema: repoQuerySchema }) q: RepoQuery) {
    return this.viewer.insights(q.repo);
  }

  @Get('groups')
  groups(@Query({ schema: repoQuerySchema }) q: RepoQuery) {
    return this.viewer.groups(q.repo);
  }

  @Get('engine')
  engineTrees(@Query({ schema: repoQuerySchema }) q: RepoQuery) {
    return this.viewer.engine(q.repo);
  }

  // Engine actions can incur model charges. Allow one run at a time per
  // repo and action (409 while running).
  @Post('engine/sync')
  @HttpCode(200)
  engineSync(@Body({ schema: engineRunSchema }) b: EngineRun) {
    return this.engine.sync(b.repo);
  }

  @Post('engine/insights')
  @HttpCode(200)
  engineInsights(@Body({ schema: engineRunSchema }) b: EngineRun) {
    return this.engine.runInsights(b.repo);
  }

  @Post('engine/pipeline')
  @HttpCode(200)
  enginePipeline(@Body({ schema: enginePipelineSchema }) b: EnginePipeline) {
    return this.engine.runPipeline(b);
  }

  @Get('impact')
  impact(@Query({ schema: repoQuerySchema }) q: RepoQuery) {
    return this.viewer.impact(q.repo);
  }

  @Get('impact/summary')
  impactSummary() {
    return this.viewer.impactSummary();
  }

  @Get('replays')
  replays(@Query({ schema: repoQuerySchema }) q: RepoQuery) {
    return this.viewer.replays(q.repo);
  }

  @Get('events/:installationId/:seq')
  event(
    @Param('installationId', { schema: uuidParam }) installationId: string,
    @Param('seq', { schema: seqParam }) seq: number,
  ) {
    return this.viewer.event(installationId, seq);
  }
}
