import { Module } from '@nestjs/common';
import { EnvModule } from '../env/env.module.js';
import { IngestController } from './ingest.controller.js';
import { IngestRepository } from './ingest.repository.js';
import { IngestService } from './ingest.service.js';

@Module({
  imports: [EnvModule],
  controllers: [IngestController],
  providers: [IngestService, IngestRepository],
})
export class IngestModule {}
