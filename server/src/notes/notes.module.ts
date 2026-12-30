import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { EnvModule } from '../env/env.module.js';
import { UiSessionGuard } from '../viewer/ui-session.guard.js';
import { NotesController, NotesUiController } from './notes.controller.js';
import { NotesRepository } from './notes.repository.js';
import { NotesService } from './notes.service.js';

// Live notes (docs/live-notes.md). The embedder is the analysis module's.
@Module({
  imports: [EnvModule, AnalysisModule],
  controllers: [NotesController, NotesUiController],
  providers: [NotesService, NotesRepository, UiSessionGuard],
})
export class NotesModule {}
