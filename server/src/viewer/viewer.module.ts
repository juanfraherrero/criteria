import { Module } from '@nestjs/common';
import { EnvModule } from '../env/env.module.js';
import { UiSessionGuard } from './ui-session.guard.js';
import { ViewerApiController, ViewerController } from './viewer.controller.js';
import { ViewerService } from './viewer.service.js';

@Module({
  imports: [EnvModule],
  controllers: [ViewerController, ViewerApiController],
  providers: [ViewerService, UiSessionGuard],
})
export class ViewerModule {}
