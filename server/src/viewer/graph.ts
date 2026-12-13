import type { EventView } from './viewer.service.js';

interface TraceTurn {
  key: string;
  prompt?: EventView;
  response?: EventView;
  advice?: string;
  steps: EventView[];
}

// The page embeds this function. It has no runtime dependencies.
export function traceTurns(
  events: EventView[],
  messages: EventView[],
): TraceTurn[] {
  const visible = new Set(messages);
  const turns = new Map<string, TraceTurn>();
  let current = 'session';
  const ordered = [...events].sort(
    (a, b) => a.capturedAt.localeCompare(b.capturedAt) || a.seq - b.seq,
  );
  for (const event of ordered) {
    const prompt =
      !event.subagentId &&
      event.role === 'user' &&
      (event.conversation || event.type === 'prompt-submitted');
    let key = event.turnId ?? current;
    if (prompt) {
      const previous = turns.get(current)?.prompt;
      const copy =
        previous &&
        previous.source !== event.source &&
        previous.text === event.text;
      if (!event.turnId && !copy) key = 'prompt:' + event.seq;
      if (
        event.turnId &&
        copy &&
        turns.get(current)?.key.startsWith('prompt:') &&
        !turns.has(key)
      ) {
        const turn = turns.get(current)!;
        turns.delete(current);
        turn.key = key;
        turns.set(key, turn);
      }
      current = key;
    }
    const turn = turns.get(key) ?? ({ key, steps: [] } as TraceTurn);
    turns.set(key, turn);
    if (prompt) {
      if (!turn.prompt || event.advice) turn.prompt = event;
    } else if (
      event.role === 'assistant' &&
      event.conversation &&
      !visible.has(event)
    ) {
      continue;
    } else if (
      visible.has(event) &&
      event.role === 'assistant' &&
      !event.subagentId &&
      !event.interim
    ) {
      if (turn.response) turn.steps.push(turn.response);
      turn.response = event;
    } else {
      turn.steps.push(event);
    }
  }
  for (const turn of turns.values()) {
    // Prefer the transcript to the hook log. Both can record the same block.
    const recorded = turn.steps
      .filter((e) => e.role === 'advice' && !e.subagentId)
      .map((e) => e.text)
      .join('\n');
    turn.advice = recorded || turn.prompt?.advice;
  }
  return [...turns.values()];
}
