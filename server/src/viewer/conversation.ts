import type { EventView } from './viewer.service.js';

type ConversationEvent = Pick<
  EventView,
  | 'seq'
  | 'subagentId'
  | 'turnId'
  | 'source'
  | 'type'
  | 'conversation'
  | 'replyHash'
>;

// The page calls this with one session in ingest order, before sorting for display.
export function conversationEvents<T extends ConversationEvent>(
  events: T[],
): T[] {
  const turns = new Map<string | null, string>();
  const copies = new Map<string, Map<string, number>>();
  return events.filter((event) => {
    const lane = event.subagentId;
    if (event.type === 'UserPromptSubmit') {
      turns.set(lane, event.turnId ?? 'prompt:' + event.seq);
    }
    if (!event.conversation || !event.replyHash) return event.conversation;
    const turn = event.turnId ?? turns.get(lane) ?? null;
    const key = JSON.stringify([lane, turn, event.replyHash]);
    const format = event.source + '/' + event.type;
    const counts = copies.get(key) ?? new Map<string, number>();
    const previous = Math.max(0, ...counts.values());
    const occurrence = (counts.get(format) ?? 0) + 1;
    counts.set(format, occurrence);
    copies.set(key, counts);
    // Match copies across formats while preserving repeated messages within a format.
    return occurrence > previous;
  });
}
