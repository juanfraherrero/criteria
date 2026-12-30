import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTokenGuard } from '../auth/api-token.guard.js';
import { AuthService } from '../auth/auth.service.js';
import { CurrentPrincipal, type Principal } from '../auth/principal.js';
import { UiSessionGuard } from '../viewer/ui-session.guard.js';
import {
  type Deliveries,
  type PullQuery,
  type RepoQuery,
  type SearchNotes,
  type VoteNote,
  type WriteNote,
  deliveriesSchema,
  noteIdParam,
  pullQuerySchema,
  repoQuerySchema,
  searchSchema,
  voteSchema,
  writeNoteSchema,
} from './notes.schemas.js';
import { NotesService } from './notes.service.js';

// Live notes for Criteria's client (docs/live-notes.md): what agents write
// while they work, for the agents working on the same repository in parallel.
@Controller('v1/notes')
@UseGuards(ApiTokenGuard)
export class NotesController {
  constructor(
    private readonly notes: NotesService,
    private readonly auth: AuthService,
  ) {}

  @Post()
  @HttpCode(200)
  async write(
    @Body({ schema: writeNoteSchema }) w: WriteNote,
    @CurrentPrincipal() p: Principal,
  ) {
    // A note may come before the session's first batch: claim the repo here too.
    await this.auth.claimSeen(p.organizationId, [w.repo]);
    await this.auth.assertRepo(p, w.repo);
    return this.notes.write(p, w);
  }

  @Get()
  async pull(
    @Query({ schema: pullQuerySchema }) q: PullQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return this.notes.pull(q);
  }

  @Post('search')
  @HttpCode(200)
  async search(
    @Body({ schema: searchSchema }) s: SearchNotes,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, s.repo);
    return { notes: await this.notes.search(s) };
  }

  @Post('deliveries')
  @HttpCode(200)
  async deliveries(
    @Body({ schema: deliveriesSchema }) d: Deliveries,
    @CurrentPrincipal() p: Principal,
  ) {
    return { stored: await this.notes.deliveries(p, d) };
  }

  // :id is the note's id or the clientId its writer gave it.
  @Post(':id/vote')
  @HttpCode(200)
  async vote(
    @Param('id', { schema: noteIdParam }) id: string,
    @Body({ schema: voteSchema }) v: VoteNote,
    @CurrentPrincipal() p: Principal,
  ) {
    return { note: await this.notes.vote(p, id, v) };
  }
}

// The viewer's read-only view of a repository's notes.
@Controller('ui/api/notes')
@UseGuards(UiSessionGuard)
export class NotesUiController {
  constructor(
    private readonly notes: NotesService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  async list(
    @Query({ schema: repoQuerySchema }) q: RepoQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return { notes: await this.notes.list(q.repo) };
  }

  @Get('stats')
  async stats(
    @Query({ schema: repoQuerySchema }) q: RepoQuery,
    @CurrentPrincipal() p: Principal,
  ) {
    await this.auth.assertRepo(p, q.repo);
    return this.notes.stats(q.repo);
  }
}
