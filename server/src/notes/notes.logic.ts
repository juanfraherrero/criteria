// Live notes' rules, pure (docs/live-notes.md). The Go client applies the same
// ones locally (internal/notes): keep them in step.

export type Scope = 'swarm' | 'repo';
export type Vote = 'confirm' | 'refute';

export const SWARM_TTL_MS = 24 * 3600 * 1000;
export const REPO_TTL_MS = 14 * 24 * 3600 * 1000;
export const MAX_WRITES_PER_SESSION = 10;
// Cosine similarity above which a new note says what an existing one says.
export const DUPLICATE_SIMILARITY = 0.92;

export function expiryOf(scope: Scope, from: Date): Date {
  return new Date(
    from.getTime() + (scope === 'repo' ? REPO_TTL_MS : SWARM_TTL_MS),
  );
}

interface Votable {
  scope: Scope;
  confirmations: number;
  refutations: number;
  status: 'active' | 'refuted';
  expiresAt: Date;
}

// A confirmation extends a note's life (never shortens it). A note is refuted
// at two refutations, or more refutations than confirmations.
export function afterVote<T extends Votable>(n: T, vote: Vote, at: Date): T {
  const out = { ...n };
  if (vote === 'confirm') {
    out.confirmations += 1;
    const e = expiryOf(n.scope, at);
    if (e > out.expiresAt) out.expiresAt = e;
  } else {
    out.refutations += 1;
  }
  if (out.refutations >= 2 || out.refutations > out.confirmations)
    out.status = 'refuted';
  return out;
}

// A note's text for spotting duplicates: lower case, letters, digits and
// underscores, single spaces (the client's notes.Normalize).
export function normalizeForDedupe(text: string): string {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .join(' ');
}

const STOP = new Set(
  `a an the and or but if then else of to in on at by for with from into is are was were be been it its
  this that these those as not no do does did done can could should would will must may might need needs
  needed have has had use uses used using make makes when where what which who why how all any some each so
  than too very just also only now new add adds fix fixes please let lets get set our we you your they them
  he she my me i up out about over after before again more most other go ts tsx js jsx py rb rs md json yaml
  yml toml txt sh`.split(/\s+/),
);

export function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 2 && !STOP.has(w)),
  );
}

function sameFile(a: string, b: string): boolean {
  return a === b || a.endsWith('/' + b) || b.endsWith('/' + a);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

interface Rankable {
  id: string;
  text: string;
  files: string[];
}

// Search: shared words (full at three) and files; with vectors, similarity
// leads and words break ties. Notes sharing nothing are left out.
export function rankNotes<T extends Rankable>(
  notes: T[],
  query: string,
  files: string[],
  vectors?: { query: number[]; notes: Map<string, number[]> },
): T[] {
  const q = words(query); // files count by path, not as words
  const scored = notes.map((n) => {
    const w = words(n.text + ' ' + n.files.join(' '));
    let shared = 0;
    for (const x of w) if (q.has(x)) shared++;
    const lexical =
      0.4 * Math.min(1, shared / 3) +
      (n.files.some((f) => files.some((g) => sameFile(f, g))) ? 0.4 : 0);
    const v = vectors?.notes.get(n.id);
    const semantic = vectors && v ? cosine(vectors.query, v) : 0;
    return {
      n,
      score: semantic + lexical,
      keep: lexical > 0 || semantic > 0.3,
    };
  });
  return scored
    .filter((s) => s.keep)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.n);
}
