import { z } from 'zod';
import type { IngestEvent } from './ingest.schemas.js';

// Each source is one agent's format, read through a schema of the fields the
// server relies on. The schemas are loose: they require what we extract and
// keep everything else, since the raw payload is stored whole. When an agent
// changes its format, add the next version here; Criteria doesn't change.

export interface Parsed {
  source: string;
  version: number;
  type: string;
  subagentId: string | null;
  turnId: string | null;
  callId: string | null;
  capturedAt: Date;
}

export type ParseResult =
  { ok: true; value: Parsed } | { ok: false; issues: string[] };

const str = z.string().min(1);
const datetime = z.iso.datetime({ offset: true });

const claudeHook = z.looseObject({
  hook_event_name: str,
  session_id: str,
  prompt_id: str.optional(),
  tool_use_id: str.optional(),
  agent_id: str.optional(),
});

const contentBlock = z.looseObject({
  type: z.string(),
  id: z.string().optional(), // tool_use
  tool_use_id: z.string().optional(), // tool_result
});

const claudeTranscriptLine = z.looseObject({
  type: str,
  timestamp: datetime.optional(),
  promptId: str.optional(),
  agentId: str.optional(),
  toolUseID: str.optional(),
  message: z
    .looseObject({
      content: z.union([z.string(), z.array(contentBlock)]).optional(),
    })
    .optional(),
});

const codexHook = z.looseObject({
  hook_event_name: str,
  session_id: str,
  turn_id: str.optional(),
  tool_use_id: str.optional(),
  call_id: str.optional(),
});

const codexRolloutLine = z.looseObject({
  timestamp: datetime,
  type: str,
  payload: z
    .looseObject({
      call_id: z.string().optional(),
      turn_id: z.string().optional(),
    })
    .optional(),
});

const codexUsage = z.looseObject({
  threadId: str,
  nativeUsageUsdMicros: z.int().nonnegative(),
});

// Criteria's own per-turn records (internal/agent/codex/record.go).
const codexTurn = z.looseObject({
  event_id: str,
  harness: z.literal('codex'),
  session_id: str,
  submission_id: str,
  received_at: datetime,
  parent_id: str.optional(), // set on an answer: its prompt's event_id
});

function issuesOf(error: z.ZodError): string[] {
  return error.issues.map(
    (i) =>
      `payload${i.path.length ? '.' + i.path.join('.') : ''}: ${i.message}`,
  );
}

function sameSession(event: IngestEvent, sessionId: string): string[] {
  return sessionId === event.sessionId
    ? []
    : [
        `payload.session_id: "${sessionId}" doesn't match the envelope's sessionId "${event.sessionId}"`,
      ];
}

function sameSubagent(
  event: IngestEvent,
  fromPayload: string | undefined,
): string[] {
  return fromPayload && event.subagentId && fromPayload !== event.subagentId
    ? [
        `payload agent id "${fromPayload}" doesn't match the envelope's subagentId "${event.subagentId}"`,
      ]
    : [];
}

// The tool call a transcript line is about: Claude writes one per line.
function claudeCallId(
  line: z.infer<typeof claudeTranscriptLine>,
): string | null {
  if (line.toolUseID) return line.toolUseID;
  const content = line.message?.content;
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    if (block.type === 'tool_use' && block.id) return block.id;
    if (block.type === 'tool_result' && block.tool_use_id)
      return block.tool_use_id;
  }
  return null;
}

export function parseEvent(event: IngestEvent): ParseResult {
  const readAt = new Date(event.readAt);
  const key = `${event.agent}.${event.kind}`;

  switch (key) {
    case 'claude.hook': {
      const r = claudeHook.safeParse(event.payload);
      if (!r.success) return { ok: false, issues: issuesOf(r.error) };
      const p = r.data;
      const issues = [
        ...sameSession(event, p.session_id),
        ...sameSubagent(event, p.agent_id),
      ];
      if (issues.length) return { ok: false, issues };
      return {
        ok: true,
        value: {
          source: 'claude.hook',
          version: 1,
          type: p.hook_event_name,
          subagentId: p.agent_id ?? event.subagentId ?? null,
          turnId: p.prompt_id ?? event.turnId ?? null,
          callId: p.tool_use_id ?? null,
          capturedAt: readAt, // hooks carry no timestamp
        },
      };
    }
    case 'claude.transcript': {
      const r = claudeTranscriptLine.safeParse(event.payload);
      if (!r.success) return { ok: false, issues: issuesOf(r.error) };
      const p = r.data;
      const issues = sameSubagent(event, p.agentId);
      if (issues.length) return { ok: false, issues };
      return {
        ok: true,
        value: {
          source: 'claude.transcript',
          version: 1,
          type: p.type,
          subagentId: p.agentId ?? event.subagentId ?? null,
          turnId: p.promptId ?? event.turnId ?? null, // assistant lines carry no promptId
          callId: claudeCallId(p),
          capturedAt: p.timestamp ? new Date(p.timestamp) : readAt,
        },
      };
    }
    case 'codex.hook': {
      const r = codexHook.safeParse(event.payload);
      if (!r.success) return { ok: false, issues: issuesOf(r.error) };
      const p = r.data;
      const issues = sameSession(event, p.session_id);
      if (issues.length) return { ok: false, issues };
      return {
        ok: true,
        value: {
          source: 'codex.hook',
          version: 1,
          type: p.hook_event_name,
          subagentId: event.subagentId ?? null,
          turnId: p.turn_id ?? event.turnId ?? null,
          callId: p.tool_use_id ?? p.call_id ?? null,
          capturedAt: readAt,
        },
      };
    }
    case 'codex.transcript': {
      const r = codexRolloutLine.safeParse(event.payload);
      if (!r.success) return { ok: false, issues: issuesOf(r.error) };
      const p = r.data;
      return {
        ok: true,
        value: {
          source: 'codex.rollout',
          version: 1,
          type: p.type,
          subagentId: event.subagentId ?? null,
          turnId: p.payload?.turn_id ?? event.turnId ?? null,
          callId: p.payload?.call_id ?? null,
          capturedAt: new Date(p.timestamp),
        },
      };
    }
    case 'codex.usage': {
      const r = codexUsage.safeParse(event.payload);
      if (!r.success) return { ok: false, issues: issuesOf(r.error) };
      if (r.data.threadId !== event.sessionId)
        return {
          ok: false,
          issues: ["payload.threadId doesn't match sessionId"],
        };
      return {
        ok: true,
        value: {
          source: 'codex.usage',
          version: 1,
          type: 'cost-state',
          subagentId: null,
          turnId: null,
          callId: null,
          capturedAt: readAt,
        },
      };
    }
    case 'codex.turn': {
      const r = codexTurn.safeParse(event.payload);
      if (!r.success) return { ok: false, issues: issuesOf(r.error) };
      const p = r.data;
      const issues = sameSession(event, p.session_id);
      if (issues.length) return { ok: false, issues };
      return {
        ok: true,
        value: {
          source: 'codex.turn',
          version: 1,
          type: p.parent_id ? 'prompt-answer' : 'prompt-submitted',
          subagentId: null,
          turnId: p.submission_id,
          callId: null,
          capturedAt: new Date(p.received_at),
        },
      };
    }
    default:
      return {
        ok: false,
        issues: [
          `kind "${event.kind}" isn't a source for agent "${event.agent}"`,
        ],
      };
  }
}
