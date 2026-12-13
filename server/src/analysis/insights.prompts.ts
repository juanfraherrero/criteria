import type { AttemptAnalysis } from './insights.schemas.js';
import { CATEGORIES, ELEMENTS } from './insights.schemas.js';

// The prompts of the two LLM steps. Pure: the inputs come from the database.

export const ATTEMPT_SYSTEM = `You analyse one attempt by a coding agent at a task in a software repository, from a digest of its session: the developer's prompts and every tool call the agent made, with failures.

Answer three things:
1. category: one of ${CATEGORIES.join(', ')} (ux = changes to the UI; endpoint = API endpoints; tests = writing tests).
2. elements: for each of ${ELEMENTS.join(', ')}, whether the FIRST prompt carries it, with the words that do. Later prompts don't count.
3. late: the facts the agent needed that the first prompt didn't give: what a later developer prompt had to add, and what the agent had to discover by reading, running or failing (a command that failed before the right one, a convention found by reading code, a file it had to search for). State each as a fact about the repository or the request, not as an action. Only facts that cost work; ignore routine reading of the files it then changed.

Never describe the solution itself.`;

export interface AttemptInput {
  branch: string;
  outcome: string;
  pr: { title: string; body: string; files: string[] } | null;
  digest: string; // renderDigest
}

export function attemptPrompt(a: AttemptInput): string {
  const pr = a.pr
    ? `Pull request: ${a.pr.title}\n${a.pr.body}\nFiles changed: ${a.pr.files.join(', ')}`
    : 'No pull request.';
  return `Attempt on branch ${a.branch} (outcome: ${a.outcome}).\n${pr}\n\nDigest of the session:\n${a.digest}`;
}

export const SYNTHESIS_SYSTEM = `You find what makes coding-agent attempts cheap or expensive, within one category of tasks in one repository, so the next agent can be told it before it starts.

You get several attempts of the same category: their outcome, metrics (tool calls, failures, tokens, cost), the first prompt, which elements that prompt carried, and the facts the agent needed but didn't get up front.

Write insights. An insight is an element of the initial context that, in this category, is present when attempts are cheap and missing when they are expensive. Two kinds:
- repo: a fact about the repository the agent had to discover (a command, where something lives, a convention, a trap). Phrase it as something to tell the agent.
- intent: something only the developer knows, that cheap attempts' prompts said and expensive ones didn't (expected behaviour, which screen, what to imitate). Phrase it as an instruction to the agent: "If the developer didn't say X, ask before starting."

Rules:
- Each insight needs evidence in at least two attempts, or a clear contrast between a cheap and an expensive attempt at the same task.
- No code, and no names that only exist in the change an attempt made: knowledge about the repository and the request, never a past solution.
- At most 6 insights, the most valuable first. Text at most two lines.
- If nothing meets the bar, return no insights.`;

export interface SynthesisAttempt {
  branch: string;
  outcome: string;
  metrics: {
    toolCalls: number;
    failedToolCalls: number;
    prompts: number;
    tokens: number | null;
    costUsd: number | null;
  };
  firstPrompt: string;
  analysis: AttemptAnalysis;
}

export function synthesisPrompt(
  repo: string,
  category: string,
  attempts: SynthesisAttempt[],
): string {
  const blocks = attempts.map((a) => {
    const present = a.analysis.elements
      .filter((e) => e.present)
      .map((e) => e.element);
    const missing = a.analysis.elements
      .filter((e) => !e.present)
      .map((e) => e.element);
    const late = a.analysis.late.map(
      (l) => `  - [${l.source}, ${l.cost}] ${l.fact} (${l.where})`,
    );
    const m = a.metrics;
    return [
      `### ${a.branch} — ${a.outcome}`,
      `intent: ${a.analysis.intent}`,
      `metrics: ${m.toolCalls} tool calls (${m.failedToolCalls} failed), ${m.prompts} developer prompts, ${m.tokens ?? '?'} tokens, ${m.costUsd ?? '?'} USD`,
      `first prompt: ${a.firstPrompt}`,
      `elements present: ${present.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'}`,
      `needed but not given up front:`,
      ...(late.length ? late : ['  - nothing']),
    ].join('\n');
  });
  return `Repository ${repo}, category "${category}", ${attempts.length} attempts.\n\n${blocks.join('\n\n')}`;
}
