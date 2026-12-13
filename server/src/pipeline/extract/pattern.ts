import type { Step } from '../../analysis/digest.js';

// What successful attempts share: steps normalised so two sessions' commands
// compare equal, then an ordered consensus. Pure.

export type Action = 'read' | 'edit' | 'run' | 'search' | 'other';
export interface NormStep {
  action: Action;
  target: string;
}

export const stepKey = (s: NormStep) =>
  s.target ? `${s.action} ${s.target}` : s.action;

const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SEARCH = new Set(['Grep', 'Glob']);
const NOISE = new Set(['ls', 'pwd', 'cat', 'echo', 'cd']);
const WITH_SUBCOMMAND = new Set(['make', 'npm', 'npx', 'go', 'git']);

// Relative, no line range (`a.ts:10-20`, `a.ts#L10`).
function cleanPath(p: string): string {
  return p
    .trim()
    .replace(/#L\d+(-L?\d+)?$/, '')
    .replace(/:\d+(-\d+)?$/, '')
    .replace(/^\.\//, '');
}

// The first meaningful command of a shell line; `cd x && npm test` is `npm test`.
function command(line: string): string | null {
  for (const part of line.split(/&&|\|\||;|\n/)) {
    const words = part
      .split('|')[0]
      .trim()
      .split(/\s+/)
      .filter((w) => w && !/^\w+=/.test(w)); // FOO=1 cmd
    if (words.length === 0) continue;
    const bin = words[0].split('/').pop() ?? words[0];
    if (NOISE.has(bin)) continue;
    if (!WITH_SUBCOMMAND.has(bin)) return bin;
    const rest = words.slice(1).filter((w) => !w.startsWith('-'));
    const sub = rest[0];
    if (!sub) return bin;
    // `npm run lint`: the script is what matters
    if (bin === 'npm' && sub === 'run' && rest[1]) return `npm run ${rest[1]}`;
    return `${bin} ${sub}`;
  }
  return null;
}

// null: noise that says nothing about the approach.
export function normalizeStep(
  step: Pick<Step, 'tool' | 'input'>,
): NormStep | null {
  if (step.tool === 'Read')
    return { action: 'read', target: cleanPath(step.input) };
  if (EDIT.has(step.tool))
    return { action: 'edit', target: cleanPath(step.input) };
  if (SEARCH.has(step.tool)) return { action: 'search', target: '' };
  if (step.tool === 'Bash') {
    const c = command(step.input);
    return c ? { action: 'run', target: c } : null;
  }
  return { action: 'other', target: step.tool };
}

export function normalizeSteps(
  steps: Pick<Step, 'tool' | 'input'>[],
): NormStep[] {
  const out: NormStep[] = [];
  for (const s of steps) {
    const n = normalizeStep(s);
    if (n) out.push(n);
  }
  return out;
}

// Index pairs (i in a, j in b) of one longest common subsequence.
function align(a: NormStep[], b: NormStep[]): [number, number][] {
  const ka = a.map(stepKey);
  const kb = b.map(stepKey);
  const dp = Array.from({ length: ka.length + 1 }, () =>
    Array.from({ length: kb.length + 1 }, () => 0),
  );
  for (let i = ka.length - 1; i >= 0; i--)
    for (let j = kb.length - 1; j >= 0; j--)
      dp[i][j] =
        ka[i] === kb[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < ka.length && j < kb.length) {
    if (ka[i] === kb[j]) {
      pairs.push([i++, j++]);
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

export function lcs(a: NormStep[], b: NormStep[]): NormStep[] {
  return align(a, b).map(([i]) => a[i]);
}

// A sequence holding every step of both, in order (shared steps once).
function merge(a: NormStep[], b: NormStep[]): NormStep[] {
  const out: NormStep[] = [];
  let pi = 0;
  let pj = 0;
  for (const [i, j] of align(a, b)) {
    out.push(...a.slice(pi, i), ...b.slice(pj, j), a[i]);
    pi = i + 1;
    pj = j + 1;
  }
  out.push(...a.slice(pi), ...b.slice(pj));
  return out;
}

export interface SupportedStep {
  step: NormStep;
  support: number; // fraction of sequences that have it, in order
}

export function consensus(
  sequences: NormStep[][],
  opts: { minSupport?: number } = {},
): SupportedStep[] {
  const minSupport = opts.minSupport ?? 0.6;
  if (sequences.length === 0) return [];
  // The fold keeps every step (a union, not an intersection), so a step one
  // session skipped can still reach the support bar.
  const candidate = sequences.reduce((acc, s) => merge(acc, s));
  const hits = Array.from({ length: candidate.length }, () => 0);
  for (const s of sequences) for (const [i] of align(candidate, s)) hits[i]++;
  return candidate
    .map((step, i) => ({ step, support: hits[i] / sequences.length }))
    .filter((c) => c.support >= minSupport);
}

// The steps that close most sequences (the definition of done).
export function doneSteps(sequences: NormStep[][]): SupportedStep[] {
  if (sequences.length === 0) return [];
  const count = new Map<string, { step: NormStep; n: number }>();
  for (const s of sequences) {
    const tail = new Map(s.slice(-3).map((x) => [stepKey(x), x]));
    for (const [k, step] of tail) {
      const c = count.get(k) ?? { step, n: 0 };
      c.n++;
      count.set(k, c);
    }
  }
  return [...count.values()]
    .map((c) => ({ step: c.step, support: c.n / sequences.length }))
    .filter((c) => c.support > 0.5)
    .sort((a, b) => b.support - a.support);
}

const rate = (seqs: NormStep[][], key: string) =>
  seqs.length === 0
    ? 0
    : seqs.filter((s) => s.some((x) => stepKey(x) === key)).length /
      seqs.length;

export interface DiscriminativeStep {
  step: NormStep;
  good: number; // fraction of good sequences with it
  bad: number; // fraction of bad ones
}

export function discriminative(
  goodSeqs: NormStep[][],
  badSeqs: NormStep[][],
  steps: NormStep[],
): DiscriminativeStep[] {
  return steps
    .map((step) => ({
      step,
      good: rate(goodSeqs, stepKey(step)),
      bad: rate(badSeqs, stepKey(step)),
    }))
    .filter((d) => d.good > d.bad);
}
