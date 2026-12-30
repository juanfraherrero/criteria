import { words } from '../notes/notes.logic.js';

// Advice without an embedder (no VOYAGE_API_KEY): the group whose name,
// category and insights share the most words with the prompt. Word overlap
// is weak evidence, so a pick is always a weak fit, and it needs at least
// MIN_SHARED words and MIN_SCORE of the prompt's words in common.
export const MIN_SHARED = 2;
export const MIN_SCORE = 0.15;

export interface LexicalNode {
  id: string;
  category: string;
  name: string | null;
  texts: string[]; // the node's insights
}

export interface LexicalPick {
  id: string;
  score: number; // shared words / the prompt's words
  shared: number;
}

export function pickByWords(
  prompt: string,
  nodes: readonly LexicalNode[],
): LexicalPick | null {
  const asked = words(prompt);
  if (asked.size === 0) return null;
  let best: LexicalPick | null = null;
  for (const n of nodes) {
    if (n.texts.length === 0) continue;
    const have = words([n.name ?? '', n.category, ...n.texts].join(' '));
    let shared = 0;
    for (const w of asked) if (have.has(w)) shared++;
    const score = shared / asked.size;
    if (shared < MIN_SHARED || score < MIN_SCORE) continue;
    if (
      !best ||
      score > best.score ||
      (score === best.score && n.id < best.id)
    ) {
      best = { id: n.id, score, shared };
    }
  }
  return best;
}
