import { ConflictException, Injectable } from '@nestjs/common';
import { AnalysisService } from '../analysis/analysis.service.js';
import { InsightsService } from '../analysis/insights.service.js';
import { insightsRequestSchema } from '../analysis/insights.schemas.js';
import { syncRequestSchema } from '../analysis/analysis.schemas.js';
import { PipelineService } from '../pipeline/pipeline.service.js';
import { groupingRequestSchema } from '../pipeline/grouping/grouping.schemas.js';
import type { EnginePipeline } from './viewer.schemas.js';

export type EngineAction = 'sync' | 'insights' | 'pipeline';

export interface RunningState {
  action: EngineAction;
  repo: string;
  startedAt: string;
}

// One run at a time per repo and action: these spend LLM money. A second
// call while one runs is a 409 carrying the running state.
export class SingleFlight {
  private readonly running = new Map<string, RunningState>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  state(action: EngineAction, repo: string): RunningState | undefined {
    return this.running.get(action + '\0' + repo);
  }

  async run<T>(
    action: EngineAction,
    repo: string,
    job: () => Promise<T>,
  ): Promise<T> {
    const key = action + '\0' + repo;
    const current = this.running.get(key);
    if (current) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: `${action} is already running for ${repo}`,
        running: current,
      });
    }
    this.running.set(key, {
      action,
      repo,
      startedAt: this.now().toISOString(),
    });
    try {
      return await job();
    } finally {
      this.running.delete(key);
    }
  }
}

// What the workspace's action buttons call, in process.
@Injectable()
export class EngineRuns {
  readonly flights = new SingleFlight();

  constructor(
    private readonly analysis: AnalysisService,
    private readonly insights: InsightsService,
    private readonly pipeline: PipelineService,
  ) {}

  sync(repo: string) {
    return this.flights.run('sync', repo, () =>
      this.analysis.sync(syncRequestSchema.parse({ repo })),
    );
  }

  runInsights(repo: string) {
    return this.flights.run('insights', repo, () =>
      this.insights.run(insightsRequestSchema.parse({ repo })),
    );
  }

  runPipeline(req: EnginePipeline) {
    return this.flights.run('pipeline', req.repo, () =>
      this.pipeline.run(groupingRequestSchema.parse(req)),
    );
  }
}
