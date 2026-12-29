import { NotFoundException } from '@nestjs/common';
import { EvalService, featureSeed, testFilesOf } from './eval.service.js';
import type { EvalRepository } from './eval.repository.js';

const files = [
  { path: 'src/a.ts' },
  { path: 'src/a.spec.ts' },
  { path: 'internal/x/x_test.go' },
  { path: 'test/app.e2e-spec.ts' },
  { path: 'README.md' },
];
const tests = ['src/a.spec.ts', 'internal/x/x_test.go', 'test/app.e2e-spec.ts'];

describe('testFilesOf', () => {
  it('keeps only the files isTestPath matches', () => {
    expect(testFilesOf({ files })).toEqual(tests);
  });

  it('is empty without files', () => {
    expect(testFilesOf({})).toEqual([]);
    expect(testFilesOf(null)).toEqual([]);
  });
});

describe('featureSeed', () => {
  it('reads merged state and merge commit', () => {
    expect(
      featureSeed({
        prNumber: 7,
        state: 'merged',
        data: { files, mergeCommit: 'abc' },
      }),
    ).toMatchObject({ prNumber: 7, merged: true, mergeCommit: 'abc' });
  });

  it('has no merge commit when the sync never stored one', () => {
    expect(
      featureSeed({ prNumber: 7, state: 'closed', data: { files } }),
    ).toMatchObject({ merged: false, mergeCommit: null });
  });
});

describe('EvalService.seed', () => {
  const repo = (over: Partial<Record<keyof EvalRepository, unknown>> = {}) =>
    ({
      session: async () => ({ id: 'u1' }),
      firstPrompt: async () => ({ seq: 3, prompt: 'add export' }),
      refAt: async () => ({ repo: 'a/b', commit: 'c0ffee' }),
      feature: async () => null,
      adviceBlock: async () => null,
      ...over,
    }) as unknown as EvalRepository;

  it('answers 404 for an unknown session', async () => {
    const s = new EvalService(repo({ session: async () => null }));
    await expect(s.seed('nope', 'org')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('assembles repo, base commit, prompt and no feature', async () => {
    expect(await new EvalService(repo()).seed('sid', 'org')).toEqual({
      sessionId: 'sid',
      repo: 'a/b',
      baseCommit: 'c0ffee',
      prompt: 'add export',
      adviceBlock: null,
      feature: null,
    });
  });

  it('returns the block injected on the first prompt', async () => {
    const s = new EvalService(repo({ adviceBlock: async () => '[criteria] x' }));
    expect((await s.seed('sid', 'org')).adviceBlock).toBe('[criteria] x');
  });

  it('includes the linked pull request', async () => {
    const s = new EvalService(
      repo({
        feature: async () => ({
          prNumber: 9,
          state: 'merged',
          data: { files, mergeCommit: 'm1' },
        }),
      }),
    );
    expect((await s.seed('sid', 'org')).feature).toEqual({
      prNumber: 9,
      merged: true,
      mergeCommit: 'm1',
      testFiles: tests,
    });
  });
});
