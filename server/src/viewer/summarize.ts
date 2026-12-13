import { createHash } from 'node:crypto';

// A one-line reading of an event for the viewer: who speaks and what, from the
// raw payload of each source. The raw event is always one click away; this
// only has to make the timeline scannable.

export type Role =
  | 'user'
  | 'advice'
  | 'assistant'
  | 'reasoning'
  | 'tool'
  | 'result'
  | 'subagent'
  | 'system';

export interface Summary {
  replyHash?: string;
  role: Role;
  text: string;
  conversation: boolean; // part of the "conversation only" view
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const clip = (s: string, n = 400) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? one.slice(0, n) + '…' : one;
};

// Only hook context can carry advice. User and tool text may quote the
// same markers, including the one in transcripts recorded before the rename.
function markedContext(parts: string[]): string {
  return parts
    .filter((part) => /^\[(criteria|thought)\]/.test(part))
    .join('\n');
}

export function attachmentAdvice(value: unknown): string {
  const attachment = obj(value);
  return attachment.type === 'hook_additional_context' &&
    Array.isArray(attachment.content)
    ? markedContext(attachment.content.map(str))
    : '';
}

function assistantReply(value: unknown, fallback = ''): Summary {
  const reply = str(value).replace(/\r\n/g, '\n').trim();
  if (!reply) return { role: 'assistant', text: fallback, conversation: false };
  return {
    role: 'assistant',
    text: clip(reply),
    conversation: true,
    replyHash: createHash('sha256').update(reply).digest('hex'),
  };
}

function toolInput(input: unknown): string {
  const i = obj(input);
  for (const k of [
    'command',
    'cmd',
    'file_path',
    'path',
    'pattern',
    'url',
    'description',
    'prompt',
    'query',
  ]) {
    if (typeof i[k] === 'string') return clip(i[k] as string, 200);
  }
  return typeof input === 'string'
    ? clip(input, 200)
    : clip(JSON.stringify(input ?? ''), 200);
}

function contentText(content: unknown): { role?: Role; text: string } {
  if (typeof content === 'string') return { text: content };
  if (!Array.isArray(content)) return { text: '' };
  const parts: string[] = [];
  let role: Role | undefined;
  for (const b of content.map(obj)) {
    const t = str(b.type);
    if (t === 'text' || t === 'input_text' || t === 'output_text')
      parts.push(str(b.text));
    else if (t === 'thinking') {
      role ??= 'reasoning';
      parts.push(str(b.thinking));
    } else if (t === 'tool_use') {
      role = 'tool';
      parts.push(`${str(b.name)} · ${toolInput(b.input)}`);
    } else if (t === 'tool_result') {
      role = 'result';
      const c = b.content;
      parts.push(typeof c === 'string' ? c : contentText(c).text);
    }
  }
  return { role, text: parts.filter(Boolean).join(' ') };
}

function claudeHook(type: string, d: Obj): Summary {
  switch (type) {
    case 'UserPromptSubmit': {
      const text = clip(str(d.prompt));
      return { role: 'user', text, conversation: text.length > 0 };
    }
    case 'PreToolUse':
      return {
        role: 'tool',
        text: `${str(d.tool_name)} · ${toolInput(d.tool_input)}`,
        conversation: false,
      };
    case 'PostToolUse':
    case 'PostToolUseFailure':
      return {
        role: 'result',
        text: `${str(d.tool_name)} ${type === 'PostToolUse' ? 'done' : 'failed'}`,
        conversation: false,
      };
    case 'Stop':
      return assistantReply(d.last_assistant_message, type);
    case 'SubagentStop':
      return {
        role: 'subagent',
        text: clip(str(d.last_assistant_message)) || type,
        conversation: true,
      };
    case 'SubagentStart':
      return {
        role: 'subagent',
        text: `started ${str(d.agent_type) || 'subagent'}`,
        conversation: true,
      };
    default:
      return {
        role: 'system',
        text: [type, str(d.source)].filter(Boolean).join(' · '),
        conversation: false,
      };
  }
}

export function summarize(
  source: string,
  type: string,
  data: unknown,
): Summary {
  const d = obj(data);
  switch (source) {
    case 'claude.hook':
    case 'codex.hook':
      return claudeHook(type, d);
    case 'claude.transcript': {
      if (type === 'attachment') {
        const advice = attachmentAdvice(d.attachment);
        if (advice) return { role: 'advice', text: advice, conversation: true };
      }
      if (type !== 'user' && type !== 'assistant')
        return { role: 'system', text: type, conversation: false };
      const { role, text } = contentText(obj(d.message).content);
      const r: Role = role ?? (type === 'user' ? 'user' : 'assistant');
      if (r === 'assistant') return assistantReply(text);
      if (r === 'user' && d.isMeta)
        return { role: 'system', text: clip(text), conversation: false };
      return { role: r, text: clip(text), conversation: true };
    }
    case 'codex.rollout': {
      const p = obj(d.payload);
      const pt = str(p.type);
      if (type === 'event_msg' && pt === 'agent_message')
        return assistantReply(p.message);
      if (type === 'response_item') {
        if (pt === 'message') {
          const role = str(p.role);
          const { text } = contentText(p.content);
          if (role === 'assistant') return assistantReply(text);
          if (role === 'developer' && Array.isArray(p.content)) {
            const advice = markedContext(
              p.content.map((part) => str(obj(part).text)),
            );
            if (advice)
              return { role: 'advice', text: advice, conversation: true };
          }
          const isUser = role === 'user';
          return {
            role: isUser ? 'user' : 'system',
            text: clip(text),
            conversation: isUser && !text.startsWith('<'),
          };
        }
        if (pt === 'reasoning') {
          const s = Array.isArray(p.summary)
            ? p.summary.map((x) => str(obj(x).text)).join(' ')
            : '';
          return {
            role: 'reasoning',
            text: clip(s) || 'reasoning',
            conversation: true,
          };
        }
        if (pt.endsWith('_call')) {
          return {
            role: 'tool',
            text: `${str(p.name)} · ${toolInput(p.input ?? p.arguments)}`,
            conversation: true,
          };
        }
        if (pt.endsWith('_call_output')) {
          const out = p.output;
          return {
            role: 'result',
            text: clip(
              typeof out === 'string' ? out : contentText(out).text,
              300,
            ),
            conversation: true,
          };
        }
      }
      return {
        role: 'system',
        text: [type, pt].filter(Boolean).join(' · '),
        conversation: false,
      };
    }
    case 'codex.usage':
      return {
        role: 'system',
        text:
          'Thread cost · $' +
          (Number(d.nativeUsageUsdMicros) / 1_000_000).toFixed(6),
        conversation: false,
      };
    case 'codex.turn':
      return type === 'prompt-submitted'
        ? {
            role: 'user',
            text: clip(str(obj(d.hook).prompt)),
            conversation: false,
          }
        : assistantReply(d.answer);
    default:
      return { role: 'system', text: type, conversation: false };
  }
}
