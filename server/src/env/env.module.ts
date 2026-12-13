import { Module } from '@nestjs/common';
import { ENV, loadEnv } from './env.js';

@Module({
  providers: [{ provide: ENV, useFactory: () => loadEnv() }],
  exports: [ENV],
})
export class EnvModule {}
