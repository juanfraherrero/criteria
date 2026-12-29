import { Module } from '@nestjs/common';
import { EnvModule } from '../env/env.module.js';
import { EvalController } from './eval.controller.js';
import { EvalRepository } from './eval.repository.js';
import { EvalService } from './eval.service.js';

@Module({
  imports: [EnvModule],
  controllers: [EvalController],
  providers: [EvalService, EvalRepository],
})
export class EvalModule {}
