import type { Step } from '../../analysis/digest.js';
import {
  CODEX_EDIT_TOOL,
  CODEX_SHELL_TOOLS,
  codexShellCommand,
  patchFiles,
} from '../../analysis/codex.js';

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

// Read-only shell commands: they look around, they are not part of the approach.
const READ_ONLY = new Set([
  'head',
  'tail',
  'grep',
  'rg',
  'find',
  'wc',
  'awk',
  'sort',
  'uniq',
  'diff',
]);
const GIT_READ_ONLY = new Set(['ls-files', 'log', 'status', 'diff', 'show']);

// The meaningful command of one simple command (no `&&`, `;` or `|`), or null
// for noise.
function simpleCommand(part: string): string | null {
  const words = part
    .trim()
    .split(/\s+/)
    .filter((w) => w && !/^\w+=/.test(w)); // FOO=1 cmd
  if (words.length === 0) return null;
  const bin = words[0].split('/').pop() ?? words[0];
  if (NOISE.has(bin) || READ_ONLY.has(bin)) return null;
  const rest = words.slice(1).filter((w) => !w.startsWith('-'));
  if (bin === 'sed') return words.includes('-n') ? null : bin;
  if (!WITH_SUBCOMMAND.has(bin)) return bin;
  const sub = rest[0];
  if (!sub) return bin;
  if (bin === 'git' && GIT_READ_ONLY.has(sub)) return null;
  // `npm run lint`: the script is what matters
  if (bin === 'npm' && sub === 'run' && rest[1]) return `npm run ${rest[1]}`;
  return `${bin} ${sub}`;
}

// Every meaningful command of a shell line, in order:
// `cd x && make setup && make check | tail` is `make setup`, `make check`.
function commands(line: string): string[] {
  const out: string[] = [];
  for (const part of line.split(/&&|\|\||;|\||\n/)) {
    const c = simpleCommand(part);
    if (c) out.push(c);
  }
  return out;
}

// A step as the steps it stands for: a shell line may chain several commands.
export function normalizeCommand(
  step: Pick<Step, 'tool' | 'input'>,
): NormStep[] {
  if (step.tool === 'Bash') {
    return commands(step.input).map((target) => ({ action: 'run', target }));
  }
  // Codex: a shell call is a shell line; apply_patch edits every file it names.
  if (CODEX_SHELL_TOOLS.has(step.tool)) {
    return commands(codexShellCommand(step.input)).map((target) => ({
      action: 'run',
      target,
    }));
  }
  if (step.tool === CODEX_EDIT_TOOL) {
    return patchFiles(step.input).map((f) => ({
      action: 'edit',
      target: cleanPath(f),
    }));
  }
  const n = normalizeStep(step);
  return n ? [n] : [];
}

// null: noise that says nothing about the approach. A shell line gives its
// first command only; normalizeCommand gives all of them.
export function normalizeStep(
  step: Pick<Step, 'tool' | 'input'>,
): NormStep | null {
  if (step.tool === 'Read')
    return { action: 'read', target: cleanPath(step.input) };
  if (EDIT.has(step.tool))
    return { action: 'edit', target: cleanPath(step.input) };
  if (SEARCH.has(step.tool)) return { action: 'search', target: '' };
  if (CODEX_SHELL_TOOLS.has(step.tool)) {
    const c = commands(codexShellCommand(step.input))[0];
    return c ? { action: 'run', target: c } : null;
  }
  if (step.tool === CODEX_EDIT_TOOL) {
    const f = patchFiles(step.input)[0];
    return f ? { action: 'edit', target: cleanPath(f) } : null;
  }
  if (step.tool === 'Bash') {
    const c = commands(step.input)[0];
    return c ? { action: 'run', target: c } : null;
  }
  return { action: 'other', target: step.tool };
}

// Consecutive repeats (the same file edited twice in a row) count once.
export function normalizeSteps(
  steps: Pick<Step, 'tool' | 'input'>[],
): NormStep[] {
  const out: NormStep[] = [];
  for (const n of steps.flatMap(normalizeCommand)) {
    const last = out[out.length - 1];
    if (!last || stepKey(last) !== stepKey(n)) out.push(n);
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

// The steps that close most sequences (the definition of done). Verification
// (`run` steps) comes first: of the last 5 steps, the commands most sequences
// end with. Only without any does it take the last 3 steps of any kind.
export function doneSteps(sequences: NormStep[][]): SupportedStep[] {
  if (sequences.length === 0) return [];
  const common = (take: number, keep: (s: NormStep) => boolean) => {
    const count = new Map<string, { step: NormStep; n: number }>();
    for (const s of sequences) {
      const tail = new Map(
        s
          .slice(-take)
          .filter(keep)
          .map((x) => [stepKey(x), x]),
      );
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
  };
  const runs = common(5, (s) => s.action === 'run');
  return runs.length ? runs : common(3, () => true);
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
