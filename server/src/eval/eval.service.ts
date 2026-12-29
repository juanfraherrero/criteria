import { Injectable, NotFoundException } from '@nestjs/common';
import { isTestPath } from '../pipeline/complexity/complexity.js';
import { EvalRepository, type FeatureFacts } from './eval.repository.js';
import type { Seed } from './eval.schemas.js';

// The PR's changed files that look like tests (features.data.files).
export function testFilesOf(data: unknown): string[] {
  const files = (data as { files?: unknown } | null)?.files;
  if (!Array.isArray(files)) return [];
  return files
    .map((f) => (f as { path?: unknown } | null)?.path)
    .filter((p): p is string => typeof p === 'string' && isTestPath(p));
}

export function featureSeed(f: FeatureFacts): NonNullable<Seed['feature']> {
  const mc = (f.data as { mergeCommit?: unknown } | null)?.mergeCommit;
  return {
    prNumber: f.prNumber,
    merged: f.state === 'merged',
    mergeCommit: typeof mc === 'string' && mc ? mc : null,
    testFiles: testFilesOf(f.data),
  };
}

@Injectable()
export class EvalService {
  constructor(private readonly repository: EvalRepository) {}

  async seed(externalId: string, organizationId: string): Promise<Seed> {
    const session = await this.repository.session(externalId, organizationId);
    if (!session) throw new NotFoundException('Session not found');
    const first = await this.repository.firstPrompt(session.id);
    const ref = await this.repository.refAt(session.id, first?.seq ?? null);
    const feature = await this.repository.feature(session.id);
    return {
      sessionId: externalId,
      repo: ref?.repo ?? null,
      baseCommit: ref?.commit ?? null,
      prompt: first?.prompt ?? '',
      // The exact block injected on the first prompt, so a "with" shadow
      // gets what the real session got (advice_log.block).
      adviceBlock: await this.repository.adviceBlock(externalId),
      feature: feature ? featureSeed(feature) : null,
    };
  }
}
