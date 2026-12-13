import { Module } from '@nestjs/common';
import { EnvModule } from '../env/env.module.js';
import { IngestController } from './ingest.controller.js';
import { IngestRepository } from './ingest.repository.js';
import { IngestService } from './ingest.service.js';
import { IngestTokenGuard } from './ingest-token.guard.js';

@Module({
  imports: [EnvModule],
  controllers: [IngestController],
  providers: [IngestService, IngestRepository, IngestTokenGuard],
})
export class IngestModule {}
