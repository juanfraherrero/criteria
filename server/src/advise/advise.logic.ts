// The pure part of advise: which category a prompt belongs to, from its
// nearest analysed attempts, and the text added to the agent's context.

export interface Neighbour {
  attemptId: string;
  category: string;
  similarity: number; // cosine similarity, 1 = same direction
}

export interface Pick {
  category: string;
  similarity: number; // the best neighbour's, in the picked category
}

// Neighbours at or above the threshold vote with their similarity.
export function pickCategory(
  near: Neighbour[],
  minSimilarity: number,
): Pick | null {
  const votes = new Map<string, { score: number; best: number }>();
  for (const n of near) {
    if (n.similarity < minSimilarity) continue;
    const v = votes.get(n.category) ?? { score: 0, best: 0 };
    v.score += n.similarity;
    v.best = Math.max(v.best, n.similarity);
    votes.set(n.category, v);
  }
  let pick: Pick | null = null;
  let top = 0;
  for (const [category, v] of votes) {
    if (v.score > top) {
      top = v.score;
      pick = { category, similarity: v.best };
    }
  }
  return pick;
}

export interface AdviceInsight {
  id: string;
  kind: string; // repo | intent
  text: string;
}

export const MAX_INSIGHTS = 8;

// Repo facts first, then what to ask; marked [criteria] so neither the agent
// nor the analysis confuses it with what the developer wrote.
export function adviceText(
  category: string,
  insights: AdviceInsight[],
): string {
  const ordered = [
    ...insights.filter((i) => i.kind === 'repo'),
    ...insights.filter((i) => i.kind !== 'repo'),
  ].slice(0, MAX_INSIGHTS);
  return [
    `[criteria] What earlier ${category} tasks in this repository taught (from recorded sessions; verify if something looks off):`,
    ...ordered.map((i) => `- ${i.text}`),
  ].join('\n');
}
