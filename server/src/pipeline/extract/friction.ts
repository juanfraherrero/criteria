import type { Digest, Step } from '../../analysis/digest.js';

// What a session learned late: signals that the agent lacked something at
// the start. Pure: a digest in, signals out. No LLM.

export type SignalKind =
  | 'dev_correction'
  | 'failed_then_changed'
  | 'exploration_before_edit'
  | 'redone_work';

export interface Signal {
  kind: SignalKind;
  turn: number; // index in digest.turns
  step: number; // index in that turn's steps (0 for a prompt)
  detail: string;
  // Fraction of the session's steps done before the signal: a cost proxy.
  costShare: number;
}

export const EDIT_TOOLS = new Set([
  'Edit',
  'Write',
  'MultiEdit',
  'NotebookEdit',
]);
const EXPLORE_TOOLS = new Set(['Read', 'Grep', 'Glob']);
const RETRY_WINDOW = 3;
const MIN_EXPLORATION = 4;

const clip = (s: string, n = 160) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? one.slice(0, n - 1) + '…' : one;
};

// "./a/b.ts" and "/repo/a/b.ts" must match "a/b.ts".
const samePath = (a: string, b: string) => {
  const x = a.replace(/^\.\//, '');
  const y = b.replace(/^\.\//, '');
  return x === y || x.endsWith('/' + y) || y.endsWith('/' + x);
};

export function signals(
  digest: Digest,
  opts: { finalFiles?: string[] } = {},
): Signal[] {
  const turns = digest.turns;
  const total = turns.reduce((n, t) => n + t.steps.length, 0);
  // steps done before each turn starts
  const before: number[] = [];
  let acc = 0;
  for (const t of turns) {
    before.push(acc);
    acc += t.steps.length;
  }
  const share = (turn: number, step: number) =>
    total === 0 ? 0 : (before[turn] + step) / total;

  const out: Signal[] = [];

  // A turn without `at` is a placeholder for steps with no recorded prompt.
  let seenPrompt = false;
  turns.forEach((t, ti) => {
    if (!t.at) return;
    if (seenPrompt)
      out.push({
        kind: 'dev_correction',
        turn: ti,
        step: 0,
        detail: clip(t.prompt),
        costShare: share(ti, 0),
      });
    seenPrompt = true;
  });

  turns.forEach((t, ti) => {
    t.steps.forEach((s, si) => {
      if (s.ok) return;
      const window = t.steps.slice(si + 1, si + 1 + RETRY_WINDOW);
      const fix = window.findIndex(
        (n: Step) => n.ok && n.tool === s.tool && n.input !== s.input,
      );
      if (fix < 0) return;
      out.push({
        kind: 'failed_then_changed',
        turn: ti,
        step: si,
        detail: `${s.tool} \`${clip(s.input, 80)}\` failed, then \`${clip(window[fix].input, 80)}\` worked`,
        costShare: share(ti, si),
      });
    });
  });

  // reads and searches before the first edit, reported once
  let explored = 0;
  let firstEdit: { turn: number; step: number } | null = null;
  scan: for (let ti = 0; ti < turns.length; ti++) {
    for (let si = 0; si < turns[ti].steps.length; si++) {
      const tool = turns[ti].steps[si].tool;
      if (EDIT_TOOLS.has(tool)) {
        firstEdit = { turn: ti, step: si };
        break scan;
      }
      if (EXPLORE_TOOLS.has(tool)) explored++;
    }
  }
  if (firstEdit && explored >= MIN_EXPLORATION)
    out.push({
      kind: 'exploration_before_edit',
      turn: firstEdit.turn,
      step: firstEdit.step,
      detail: `${explored} reads and searches before the first edit`,
      costShare: share(firstEdit.turn, firstEdit.step),
    });

  const finalFiles = opts.finalFiles;
  if (finalFiles) {
    const seen = new Set<string>();
    turns.forEach((t, ti) =>
      t.steps.forEach((s, si) => {
        if (!EDIT_TOOLS.has(s.tool) || !s.input || seen.has(s.input)) return;
        if (finalFiles.some((f) => samePath(f, s.input))) return;
        seen.add(s.input);
        out.push({
          kind: 'redone_work',
          turn: ti,
          step: si,
          detail: `${s.input} was edited but is not in the final change`,
          costShare: share(ti, si),
        });
      }),
    );
  }

  return out.sort((a, b) => a.turn - b.turn || a.step - b.step);
}

// Same fact, different wording: lowercase, no punctuation, one space.
export function normalizeKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Fact {
  sessionId: string;
  key: string;
  text: string;
}

export interface RecurringFact {
  key: string; // normalised
  text: string; // first wording seen
  count: number; // distinct sessions
  sessionIds: string[];
}

export function recurring(facts: Fact[], minSessions = 2): RecurringFact[] {
  const groups = new Map<string, { text: string; sessions: Set<string> }>();
  for (const f of facts) {
    const key = normalizeKey(f.key);
    if (!key) continue;
    const g = groups.get(key) ?? { text: f.text, sessions: new Set<string>() };
    g.sessions.add(f.sessionId);
    groups.set(key, g);
  }
  return [...groups]
    .map(([key, g]) => ({
      key,
      text: g.text,
      count: g.sessions.size,
      sessionIds: [...g.sessions],
    }))
    .filter((g) => g.count >= minSessions)
    .sort((a, b) => b.count - a.count);
}
