import { Injectable } from '@nestjs/common';
import type { ExtractResult } from './extract/extract.schemas.js';
import { ExtractService } from './extract/extract.service.js';
import type {
  GroupingRequest,
  GroupingResult,
} from './grouping/grouping.schemas.js';
import { GroupingService } from './grouping/grouping.service.js';

export type PipelineResult = GroupingResult & { extract: ExtractResult };

// Grouping, then extraction of every node: what `POST /v1/analysis/pipeline`
// and the workspace's Engine view both run.
@Injectable()
export class PipelineService {
  constructor(
    private readonly grouping: GroupingService,
    private readonly extract: ExtractService,
  ) {}

  async run(req: GroupingRequest): Promise<PipelineResult> {
    const grouped = await this.grouping.run(req);
    const extract = await this.extract.run({
      repo: req.repo,
      minCount: req.minCount,
      similarityThreshold: req.similarityThreshold,
      force: req.force,
    });
    return { ...grouped, extract };
  }
}
