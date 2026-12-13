// One session as a timeline to replay in the viewer's side-by-side player:
// what the developer asked, the advice Criteria injected, each tool call and
// its result, the agent's text, with the time since the session started and
// the running token count. Pure: Claude transcript lines in, lines out.

import type { DigestEvent } from '../analysis/digest.js';
import { attachmentAdvice } from './summarize.js';

export type PlaybackKind = 'prompt' | 'advice' | 'text' | 'tool' | 'result';

export interface PlaybackLine {
  t: number; // ms since the first transcript line
  kind: PlaybackKind;
  text: string;
  ok?: boolean; // results: false when the tool failed
  subagent?: boolean;
  tokens: number; // all tokens so far (input, output, cache), weighted for cost
}

export interface Playback {
  durationMs: number;
  tokens: number; // the weighted total at the end
  costUsd: number | null; // what Claude reported for the session
  lines: PlaybackLine[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0;

function clip(s: string, n: number) {
  const t = s.trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function toolLine(name: string, input: Obj, cwd: string): string {
  const rel = (p: string) =>
    cwd && p.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : p;
  if (name === 'Bash') return '$ ' + clip(str(input.command), 300);
  if (input.file_path) return name + ' ' + rel(str(input.file_path));
  if (input.pattern)
    return clip(`${name} ${str(input.pattern)} ${rel(str(input.path))}`, 200);
  if (input.description) return clip(`${name} ${str(input.description)}`, 200);
  return clip(`${name} ${JSON.stringify(input)}`, 200);
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content.map((b) => str(obj(b).text)).join('\n');
  return '';
}

// Tokens weighted by what they cost relative to fresh input, so the player
// can spread the session's reported cost over its timeline.
function weighted(u: Obj): number {
  return (
    num(u.input_tokens) +
    num(u.output_tokens) * 5 +
    num(u.cache_creation_input_tokens) * 1.25 +
    num(u.cache_read_input_tokens) * 0.1
  );
}

export function playback(
  events: DigestEvent[],
  logged?: { prompt: string; block: string },
): Playback {
  const lines = events
    .filter((e) => e.source === 'claude.transcript')
    .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
  // The attachment records the actual text. Use the logged block only
  // when there is no main-agent attachment in the recording.
  let advice =
    logged &&
    !lines.some(
      (e) =>
        !e.subagentId &&
        e.type === 'attachment' &&
        attachmentAdvice(obj(e.data).attachment),
    )
      ? logged
      : undefined;
  const out: PlaybackLine[] = [];
  const seen = new Set<string>();
  let tokens = 0;
  let cost: number | null = null;
  // A line's own timestamp is when it happened; capturedAt is when the hook
  // read it, which can lag.
  const when = (e: DigestEvent) =>
    Date.parse(str(obj(e.data).timestamp)) || e.capturedAt.getTime();
  const start = lines.length ? Math.min(...lines.map(when)) : 0;
  let end = start;

  for (const e of lines) {
    const line = obj(e.data);
    const at = when(e);
    const t = Math.max(0, at - start);
    end = Math.max(end, at);
    const sub = e.subagentId ? { subagent: true } : {};
    const push = (
      kind: PlaybackKind,
      text: string,
      extra: Partial<PlaybackLine> = {},
    ) =>
      out.push({ t, kind, text, tokens: Math.round(tokens), ...sub, ...extra });

    if (e.type === 'cost-state') {
      cost = Math.max(cost ?? 0, num(line.totalCostUSD));
      continue;
    }
    if (e.type === 'attachment') {
      const block = attachmentAdvice(line.attachment);
      if (block) push('advice', block);
      continue;
    }
    if (e.type === 'user') {
      const prompt = (text: string) => {
        push('prompt', clip(text, 2000));
        if (advice && advice.prompt.trim() === text.trim()) {
          push('advice', advice.block);
          advice = undefined;
        }
      };
      const content = obj(line.message).content;
      if (typeof content === 'string') {
        if (
          !e.subagentId &&
          !line.isMeta &&
          content.trim() &&
          !content.startsWith('<')
        )
          prompt(content);
        continue;
      }
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        const block = obj(b);
        if (block.type === 'tool_result') {
          const failed = block.is_error === true;
          const text = resultText(block.content).trim();
          push(
            'result',
            clip(
              text
                .split('\n')
                .slice(0, failed ? 6 : 3)
                .join('\n'),
              400,
            ),
            { ok: !failed },
          );
        } else if (block.type === 'text' && !e.subagentId && !line.isMeta) {
          const text = str(block.text).trim();
          if (text && !text.startsWith('<')) prompt(text);
        }
      }
      continue;
    }
    if (e.type === 'assistant') {
      const message = obj(line.message);
      const id = str(message.id);
      if (id && !seen.has(id)) {
        seen.add(id);
        tokens += weighted(obj(message.usage));
      }
      const content = Array.isArray(message.content) ? message.content : [];
      for (const b of content) {
        const block = obj(b);
        if (block.type === 'text' && str(block.text).trim())
          push('text', clip(str(block.text), 600));
        else if (block.type === 'tool_use')
          push(
            'tool',
            toolLine(str(block.name), obj(block.input), str(line.cwd)),
          );
      }
    }
  }
  return {
    durationMs: end - start,
    tokens: Math.round(tokens),
    costUsd: cost,
    lines: out,
  };
}
