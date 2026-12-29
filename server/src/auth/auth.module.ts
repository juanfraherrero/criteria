import { Global, Module } from '@nestjs/common';
import { EnvModule } from '../env/env.module.js';
import { ApiTokenGuard } from './api-token.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';

// Global: every feature module guards its endpoints with ApiTokenGuard and
// checks repository access through AuthService.
@Global()
@Module({
  imports: [EnvModule],
  controllers: [AuthController],
  providers: [AuthRepository, AuthService, ApiTokenGuard],
  exports: [AuthRepository, AuthService, ApiTokenGuard],
})
export class AuthModule {}
