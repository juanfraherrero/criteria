// Stage D, pure core: which insights fit a prompt's tree node, and the text
// injected on a session's first prompt. No I/O.

export type InsightKind = 'fact' | 'ask' | 'playbook' | 'done';
export type Fit = 'strong' | 'weak' | 'none';
export type Mode = 'ask' | 'assume';

export interface DeliverableInsight {
  id: string;
  kind: InsightKind;
  text: string;
  evidence: number; // attempts that support it
  savingUsd: number | null; // measured saving, null when not measured yet
  fresh: boolean; // false when the code it describes has changed since
  steps?: string[]; // a playbook's ordered steps
}

export interface FitInput {
  similarity: number;
  nodeDepth: number;
  nodeMembers: number;
}

export interface FitThresholds {
  strong?: number;
  weak?: number;
  minMembers?: number;
}

// Unmeasured insights still rank by evidence instead of dropping to zero.
const DEFAULT_SAVING = 0.01;

// Defaults calibrated on a real run: with voyage-4-lite, relevant prompts sat
// at 0.43 to 0.57 from their node centroid. The server can override them
// (ADVISE_FIT_STRONG, ADVISE_FIT_WEAK).
export function fitFor(
  { similarity, nodeMembers }: FitInput,
  { strong = 0.5, weak = 0.35, minMembers = 3 }: FitThresholds = {},
): Fit {
  if (similarity >= strong && nodeMembers >= minMembers) return 'strong';
  if (similarity >= weak) return 'weak';
  return 'none';
}

const score = (i: DeliverableInsight) =>
  i.evidence * (i.savingUsd ?? DEFAULT_SAVING);

// Stale last, then by expected value; the id keeps the order deterministic.
export function rank(insights: DeliverableInsight[]): DeliverableInsight[] {
  return [...insights].sort(
    (a, b) =>
      Number(b.fresh) - Number(a.fresh) ||
      score(b) - score(a) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

const ALLOWED: Record<Fit, readonly InsightKind[]> = {
  strong: ['fact', 'ask', 'playbook', 'done'],
  weak: ['fact', 'done'], // a loose match is no basis for steps or questions
  none: [],
};

export function select(
  insights: DeliverableInsight[],
  fit: Fit,
  { maxItems = 12 }: { maxItems?: number } = {},
): DeliverableInsight[] {
  const allowed = ALLOWED[fit];
  return rank(insights)
    .filter((i) => allowed.includes(i.kind))
    .slice(0, maxItems);
}

export interface BlockInput {
  nodeName: string;
  attempts: number;
  fit: Fit;
  mode: Mode;
  insights: DeliverableInsight[];
}

export interface Block {
  text: string;
  insightIds: string[];
  kinds: InsightKind[];
}

function askLine(text: string, mode: Mode): string {
  return mode === 'ask'
    ? `- ask the developer before starting: ${text}`
    : `- assume the most reasonable answer and state it: ${text}`;
}

// Marked [criteria] so neither the agent nor the analysis confuses it with
// what the developer wrote.
export function buildBlock(
  input: BlockInput,
  opts: { maxItems?: number } = {},
): Block | null {
  const picked = select(input.insights, input.fit, opts);
  if (picked.length === 0) return null;

  const facts = picked.filter((i) => i.kind === 'fact');
  // One playbook per block: two paths would contradict each other.
  const playbook = picked.find(
    (i) => i.kind === 'playbook' && (i.steps?.length ?? 0) > 0,
  );
  const dones = picked.filter((i) => i.kind === 'done');
  const asks = picked.filter((i) => i.kind === 'ask');

  const lines = [
    `[criteria] Similar to "${input.nodeName}" (${input.attempts} earlier attempts in this repository; verify if something looks off).`,
  ];
  const used: DeliverableInsight[] = [];
  const section = (
    title: string,
    body: string[],
    from: DeliverableInsight[],
  ) => {
    if (body.length === 0) return;
    lines.push('', title, ...body);
    used.push(...from);
  };

  section(
    'Repo facts:',
    facts.map((i) => `- ${i.text}`),
    facts,
  );
  section(
    'Path that worked:',
    (playbook?.steps ?? []).map((s, n) => `${n + 1}. ${s}`),
    playbook ? [playbook] : [],
  );
  section(
    'Before finishing:',
    dones.map((i) => `- ${i.text}`),
    dones,
  );
  section(
    'If the developer did not say it:',
    asks.map((i) => askLine(i.text, input.mode)),
    asks,
  );

  if (used.length === 0) return null;
  return {
    text: lines.join('\n'),
    insightIds: used.map((i) => i.id),
    kinds: used.map((i) => i.kind),
  };
}
