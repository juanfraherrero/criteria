import { complexity, shapeFromFiles, type TaskShape } from './complexity.js';

const shape = (over: Partial<TaskShape> = {}): TaskShape => ({
  filesChanged: 1,
  additions: 5,
  deletions: 0,
  newFiles: 0,
  testFilesChanged: 0,
  areas: 1,
  ...over,
});

describe('complexity', () => {
  it('scores a tiny change 1', () => {
    expect(complexity(shape()).score).toBe(1);
  });

  it('scores a medium change 3', () => {
    const c = complexity(
      shape({ filesChanged: 5, additions: 120, deletions: 30, areas: 2 }),
    );
    expect(c.score).toBe(3);
  });

  it('scores a large cross-cutting change 5', () => {
    const c = complexity(
      shape({
        filesChanged: 40,
        additions: 2000,
        deletions: 500,
        newFiles: 12,
        areas: 6,
      }),
    );
    expect(c.score).toBe(5);
  });

  it('weighs test files less than code', () => {
    const code = shape({ filesChanged: 6, additions: 150 });
    const tested = shape({ ...code, testFilesChanged: 4 });
    expect(complexity(tested).score).toBeLessThan(complexity(code).score);
  });

  it('is deterministic and explains itself', () => {
    const s = shape({ filesChanged: 4, additions: 90, areas: 2 });
    expect(complexity(s)).toEqual(complexity({ ...s }));
    expect(complexity(s).reasons.length).toBeGreaterThan(0);
  });

  it('survives an empty shape', () => {
    const c = complexity(
      shape({ filesChanged: 0, additions: 0, areas: 0, testFilesChanged: 0 }),
    );
    expect(c.score).toBe(1);
  });
});

describe('shapeFromFiles', () => {
  const files = [
    {
      path: 'server/src/a.ts',
      additions: 10,
      deletions: 2,
      status: 'modified',
    },
    {
      path: 'server/src/a.spec.ts',
      additions: 5,
      deletions: 0,
      status: 'added',
    },
    { path: 'cmd/main.go', additions: 3, deletions: 1, status: 'modified' },
    { path: 'internal/x_test.go', additions: 4, deletions: 0, status: 'added' },
    { path: 'web/__tests__/y.js', additions: 1, deletions: 0, status: 'added' },
    { path: 'README.md', additions: 1, deletions: 1, status: 'modified' },
  ];

  it('sums lines and counts files and new files', () => {
    expect(shapeFromFiles(files)).toMatchObject({
      filesChanged: 6,
      additions: 24,
      deletions: 4,
      newFiles: 3,
    });
  });

  it('counts distinct top-level areas, with root files as one area', () => {
    expect(shapeFromFiles(files).areas).toBe(5);
  });

  it('recognises spec, test, __tests__ and _test.go files', () => {
    expect(shapeFromFiles(files).testFilesChanged).toBe(3);
  });

  it('handles no files', () => {
    expect(shapeFromFiles([])).toMatchObject({ filesChanged: 0, areas: 0 });
  });
});
