// Deterministic task complexity (1 to 5) from the shape of a pull request.
// Pure: no I/O, same input, same score.

export interface TaskShape {
  filesChanged: number;
  additions: number;
  deletions: number;
  newFiles: number;
  testFilesChanged: number;
  /** Distinct top-level directories touched. */
  areas: number;
}

export interface PrFile {
  path: string;
  additions: number;
  deletions: number;
  status: string;
}

export type ComplexityScore = 1 | 2 | 3 | 4 | 5;

export interface Complexity {
  score: ComplexityScore;
  reasons: string[];
}

// spec/test/__tests__ conventions: foo.spec.ts, foo.test.js, foo_test.go,
// test_foo.py, and anything under a test/tests/__tests__ directory.
const TEST_DIR = /(^|\/)(__tests__|tests?)\//i;
const TEST_FILE =
  /(\.(spec|test)\.[a-z0-9]+$)|(_test\.go$)|((^|\/)test_[^/]*\.py$)/i;

export function isTestPath(path: string): boolean {
  return TEST_DIR.test(path) || TEST_FILE.test(path);
}

/** Top-level directory of a path; root-level files share one area. */
function areaOf(path: string): string {
  const i = path.indexOf('/');
  return i === -1 ? '.' : path.slice(0, i);
}

export function shapeFromFiles(files: PrFile[]): TaskShape {
  const areas = new Set<string>();
  let additions = 0;
  let deletions = 0;
  let newFiles = 0;
  let testFilesChanged = 0;
  for (const f of files) {
    additions += f.additions;
    deletions += f.deletions;
    if (f.status === 'added') newFiles += 1;
    if (isTestPath(f.path)) testFilesChanged += 1;
    areas.add(areaOf(f.path));
  }
  return {
    filesChanged: files.length,
    additions,
    deletions,
    newFiles,
    testFilesChanged,
    areas: areas.size,
  };
}

/*
 * Rule table. Each dimension adds points; the total maps to the score.
 *
 * Tests count half: a test file weighs 0.5 in the file count, and the line
 * count is scaled by 1 - 0.5 * (share of files that are tests). So a change
 * that comes with tests is not scored higher for having them.
 *
 *   weighted lines  <20: 0   <100: 1   <400: 2   <1500: 3   else: 4
 *   weighted files  <=2: 0   <=5: 1    <=15: 2   else: 3
 *   new files       <3: 0    <10: 1    else: 2
 *   areas           1: 0     2-3: 1    4+: 2
 *
 *   points  0-1: 1   2-3: 2   4-5: 3   6-7: 4   8+: 5
 */
function bucket(value: number, upperBounds: number[]): number {
  const i = upperBounds.findIndex((b) => value < b);
  return i === -1 ? upperBounds.length : i;
}

export function complexity(shape: TaskShape): Complexity {
  const files = Math.max(shape.filesChanged, 0);
  const tests = Math.min(Math.max(shape.testFilesChanged, 0), files);
  const testShare = files === 0 ? 0 : tests / files;
  const lines = (shape.additions + shape.deletions) * (1 - 0.5 * testShare);
  const effFiles = files - 0.5 * tests;

  const linePts = bucket(lines, [20, 100, 400, 1500]);
  const filePts = bucket(effFiles, [2.5, 5.5, 15.5]);
  const newPts = bucket(shape.newFiles, [3, 10]);
  const areaPts = shape.areas <= 1 ? 0 : shape.areas <= 3 ? 1 : 2;

  const points = linePts + filePts + newPts + areaPts;
  let score: ComplexityScore;
  if (points <= 1) score = 1;
  else if (points <= 3) score = 2;
  else if (points <= 5) score = 3;
  else if (points <= 7) score = 4;
  else score = 5;

  const reasons = [
    `${Math.round(lines)} weighted changed lines (+${linePts})`,
    `${effFiles} weighted files (+${filePts})`,
    `${shape.newFiles} new files (+${newPts})`,
    `${shape.areas} areas (+${areaPts})`,
  ];
  return { score, reasons };
}
