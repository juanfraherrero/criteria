import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { EnvModule } from '../env/env.module.js';
import { PipelineModule } from '../pipeline/pipeline.module.js';
import { AccountController } from './account.controller.js';
import { EngineRuns } from './engine.runs.js';
import { UiSessionGuard } from './ui-session.guard.js';
import { ViewerApiController, ViewerController } from './viewer.controller.js';
import { ViewerService } from './viewer.service.js';

@Module({
  imports: [EnvModule, AnalysisModule, PipelineModule],
  controllers: [ViewerController, ViewerApiController, AccountController],
  providers: [ViewerService, EngineRuns, UiSessionGuard],
})
export class ViewerModule {}
