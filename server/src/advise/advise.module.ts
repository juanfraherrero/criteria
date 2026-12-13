import { Module } from '@nestjs/common';
import { embedderProvider } from '../analysis/voyage.js';
import { EnvModule } from '../env/env.module.js';
import { IngestTokenGuard } from '../ingest/ingest-token.guard.js';
import { AdviseController } from './advise.controller.js';
import { AdviseRepository } from './advise.repository.js';
import { AdviseService } from './advise.service.js';

@Module({
  imports: [EnvModule],
  controllers: [AdviseController],
  providers: [
    AdviseService,
    AdviseRepository,
    IngestTokenGuard,
    embedderProvider,
  ],
})
export class AdviseModule {}
