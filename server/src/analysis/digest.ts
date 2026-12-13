// The digest of an attempt: what the developer asked, what the agent did
// (each tool call, OK or failed) and what it cost. Built from Claude Code
// transcript lines and Codex events, without an LLM. Pure: events in, digest out. The text
// rendering is what the LLM steps read instead of the raw trace.

import {
  CODEX_EDIT_TOOL,
  CODEX_SHELL_TOOLS,
  codexShellCommand,
  patchFiles,
} from './codex.js';
import { SessionUsage, usageTotals } from './usage.js';

export interface DigestEvent {
  sessionId: string;
  source: string;
  type: string;
  subagentId: string | null;
  capturedAt: Date;
  data: unknown;
}

export interface Step {
  tool: string;
  input: string; // short: the command, the file, the pattern
  ok: boolean;
  error?: string; // first lines of a failed result
  subagent?: boolean;
}

export interface Turn {
  sessionId: string;
  at: string;
  prompt: string;
  steps: Step[];
  interrupted: boolean; // the developer stopped the agent in this turn
}

export interface Metrics {
  sessions: number;
  prompts: number; // the developer's own prompts
  interruptions: number;
  assistantMessages: number;
  toolCalls: number;
  failedToolCalls: number;
  failedCommands: { command: string; count: number }[]; // Bash, failed more than once
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number | null;
  };
  tokensBeforeFirstEdit: number | null; // null: never edited
  costUsd: number | null; // Session totals from Claude or Codex, or a labeled estimate.
  costSource: 'reported' | 'estimated' | null;
  durationMs: number;
  filesRead: number;
  filesEdited: number;
  filesReadNotEdited: number;
  subagents: number;
  model: string | null;
}

export interface Digest {
  turns: Turn[];
  metrics: Metrics;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READ_TOOLS = new Set(['Read']);

// A Codex call's input as one short string: the shell line of a shell call,
// the files (one per line) of an apply_patch, the raw arguments otherwise.
function codexInput(tool: string, raw: string): string {
  if (CODEX_SHELL_TOOLS.has(tool)) {
    const cmd = codexShellCommand(raw);
    if (cmd) return clip(cmd, 200);
  }
  if (tool === CODEX_EDIT_TOOL) {
    const files = patchFiles(raw);
    if (files.length) return files.join('\n').slice(0, 400);
  }
  return clip(raw, 200);
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function clip(s: string, n: number) {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? one.slice(0, n - 1) + '…' : one;
}

// A prompt the developer typed: not a tool result, not the harness's own
// (`<task-notification>`, `<command-name>`…), not a meta line.
function devPrompt(line: Obj): string | null {
  if (line.isMeta || line.isSidechain) return null;
  const content = obj(line.message).content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    if (content.some((b) => obj(b).type === 'tool_result')) return null;
    text = content.map((b) => str(obj(b).text)).join('\n');
  }
  text = text.trim();
  if (!text || text.startsWith('<')) return null;
  return text;
}

function shortInput(tool: string, input: Obj, cwd: string): string {
  const rel = (p: string) =>
    cwd && p.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : p;
  if (tool === 'Bash') return clip(str(input.command), 200);
  if (input.file_path) return rel(str(input.file_path));
  if (input.notebook_path) return rel(str(input.notebook_path));
  if (input.pattern)
    return clip(`${str(input.pattern)} ${rel(str(input.path))}`, 160);
  if (input.description) return clip(str(input.description), 160);
  return clip(JSON.stringify(input), 160);
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content.map((b) => str(obj(b).text)).join('\n');
  return '';
}

// A subagent's events read as an attempt of their own: its transcript is a
// sidechain whose first user message is the prompt its parent gave it.
// Re-rooted, the digest takes that prompt as the attempt's and its tool
// calls as the attempt's own steps (not marked subagent).
export function asMainThread(e: DigestEvent): DigestEvent {
  const line = obj(e.data);
  return {
    ...e,
    subagentId: null,
    data: line.isSidechain ? { ...line, isSidechain: false } : e.data,
  };
}

export function digest(events: DigestEvent[]): Digest {
  const sorted = [...events].sort(
    (a, b) => a.capturedAt.getTime() - b.capturedAt.getTime(),
  );
  const turns: Turn[] = [];
  const pending = new Map<string, Step>(); // tool_use id → step, until its result
  const pendingCommand = new Map<string, string>();
  const seenMessages = new Set<string>();
  const failedCommands = new Map<string, number>();
  const filesRead = new Set<string>();
  const filesEdited = new Set<string>();
  const usage = new Map<string, SessionUsage>();
  const subagents = new Set<string>();
  let tokensBeforeFirstEdit: number | null = null;
  let assistantMessages = 0;
  let toolCalls = 0;
  let failedToolCalls = 0;
  let interruptions = 0;
  let model: string | null = null;
  let first: Date | null = null;
  let last: Date | null = null;

  const current = (sessionId: string): Turn => {
    let t = [...turns].reverse().find((x) => x.sessionId === sessionId);
    if (!t) {
      t = {
        sessionId,
        at: '',
        prompt: '(no prompt recorded)',
        steps: [],
        interrupted: false,
      };
      turns.push(t);
    }
    return t;
  };

  for (const e of sorted) {
    let session = usage.get(e.sessionId);
    if (!session) {
      session = new SessionUsage();
      usage.set(e.sessionId, session);
    }
    session.record(e.source, e.type, e.data);
    // The background lookup can finish after the agent stops.
    if (e.source === 'codex.usage') continue;
    if (e.source !== 'claude.transcript' && !e.source.startsWith('codex.'))
      continue;
    if (e.subagentId) subagents.add(e.subagentId);
    first ??= e.capturedAt;
    last = e.capturedAt;
    const line = obj(e.data);
    const cwd = str(line.cwd);

    if (e.source.startsWith('codex.')) {
      const payload = obj(line.payload);
      if (
        e.source === 'codex.hook' &&
        e.type === 'UserPromptSubmit' &&
        !e.subagentId &&
        str(line.prompt)
      ) {
        turns.push({
          sessionId: e.sessionId,
          at: e.capturedAt.toISOString(),
          prompt: str(line.prompt),
          steps: [],
          interrupted: false,
        });
      }
      if (e.source !== 'codex.rollout') continue;
      if (e.type === 'token_usage_record' || e.type === 'turn_context')
        model ??= str(payload.model) || null;
      if (e.type !== 'response_item') continue;
      const id = e.sessionId + ':' + str(payload.call_id);
      if (
        payload.type === 'function_call' ||
        payload.type === 'custom_tool_call'
      ) {
        const tool = str(payload.name);
        const raw = str(payload.arguments) || str(payload.input);
        const step: Step = { tool, input: codexInput(tool, raw), ok: true };
        if (e.subagentId) step.subagent = true;
        current(e.sessionId).steps.push(step);
        pending.set(id, step);
        toolCalls++;
        if (tool === CODEX_EDIT_TOOL) {
          for (const f of patchFiles(raw)) filesEdited.add(f);
          tokensBeforeFirstEdit ??= usageTotals(
            [...usage.values()].map((x) => x.reading()),
          ).tokens;
        }
      } else if (
        payload.type === 'function_call_output' ||
        payload.type === 'custom_tool_call_output'
      ) {
        const step = pending.get(id);
        if (step && payload.is_error === true) {
          step.ok = false;
          step.error = clip(str(payload.output), 300);
          failedToolCalls++;
        }
        pending.delete(id);
      }
      continue;
    }

    if (e.type === 'user') {
      const content = obj(line.message).content;
      if (!e.subagentId) {
        const prompt = devPrompt(line);
        if (prompt) {
          if (prompt.startsWith('[Request interrupted')) {
            interruptions++;
            current(e.sessionId).interrupted = true;
          } else {
            turns.push({
              sessionId: e.sessionId,
              at: e.capturedAt.toISOString(),
              prompt,
              steps: [],
              interrupted: false,
            });
          }
          continue;
        }
      }
      if (Array.isArray(content)) {
        for (const b of content) {
          const block = obj(b);
          if (block.type !== 'tool_result') continue;
          const id = str(block.tool_use_id);
          const step = pending.get(id);
          if (!step) continue;
          pending.delete(id);
          if (block.is_error === true) {
            step.ok = false;
            step.error = clip(resultText(block.content), 300);
            failedToolCalls++;
            const command = pendingCommand.get(id);
            if (command)
              failedCommands.set(
                command,
                (failedCommands.get(command) ?? 0) + 1,
              );
          }
          pendingCommand.delete(id);
        }
      }
      continue;
    }

    if (e.type === 'assistant') {
      const message = obj(line.message);
      const id = str(message.id);
      if (id && !seenMessages.has(id)) {
        seenMessages.add(id);
        assistantMessages++;
        model ??= str(message.model) || null;
      }
      const content = Array.isArray(message.content) ? message.content : [];
      for (const b of content) {
        const block = obj(b);
        if (block.type !== 'tool_use') continue;
        const tool = str(block.name);
        const input = obj(block.input);
        const step: Step = {
          tool,
          input: shortInput(tool, input, cwd),
          ok: true,
        };
        if (e.subagentId) step.subagent = true;
        toolCalls++;
        current(e.sessionId).steps.push(step);
        pending.set(str(block.id), step);
        if (tool === 'Bash')
          pendingCommand.set(str(block.id), clip(str(input.command), 120));
        const path = str(input.file_path);
        if (READ_TOOLS.has(tool) && path) filesRead.add(path);
        if (EDIT_TOOLS.has(tool)) {
          if (path) filesEdited.add(path);
          tokensBeforeFirstEdit ??= usageTotals(
            [...usage.values()].map((x) => x.reading()),
          ).tokens;
        }
      }
    }
  }

  const sessions = [...usage.values()];
  const totals = usageTotals(sessions.map((s) => s.reading()));
  let costUsd = totals.costUsd;
  let costSource: Metrics['costSource'] = costUsd === null ? null : 'reported';
  if (costUsd === null && sessions.length) {
    // Use each reported total first. Any estimated part makes the sum an estimate.
    const parts = sessions.map((s) => s.reading().costUsd ?? s.estimatedCost());
    if (parts.every((c) => c !== null)) {
      costUsd = usageTotals(
        parts.map((c) => ({ tokens: 0, costUsd: c, synthetic: false })),
      ).costUsd;
      costSource = 'estimated';
    }
  }
  const tokens = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: totals.tokens,
  };
  for (const { parts } of sessions) {
    tokens.input += parts.input;
    tokens.output += parts.output;
    tokens.cacheRead += parts.cacheRead;
    tokens.cacheWrite += parts.cacheWrite;
  }
  return {
    turns: turns.filter((t) => t.at || t.steps.length),
    metrics: {
      sessions: sessions.length,
      prompts: turns.filter((t) => t.at).length,
      interruptions,
      assistantMessages,
      toolCalls,
      failedToolCalls,
      failedCommands: [...failedCommands]
        .filter(([, count]) => count > 1)
        .map(([command, count]) => ({ command, count }))
        .sort((a, b) => b.count - a.count),
      tokens,
      tokensBeforeFirstEdit,
      costUsd,
      costSource,
      durationMs: first && last ? last.getTime() - first.getTime() : 0,
      filesRead: filesRead.size,
      filesEdited: filesEdited.size,
      filesReadNotEdited: [...filesRead].filter((f) => !filesEdited.has(f))
        .length,
      subagents: subagents.size,
      model,
    },
  };
}

// The digest as text for an LLM: one line per step, failures marked, capped.
export function renderDigest(d: Digest, maxChars = 60_000): string {
  const m = d.metrics;
  const out: string[] = [
    `sessions ${m.sessions} · prompts ${m.prompts} · interruptions ${m.interruptions} · tool calls ${m.toolCalls} (${m.failedToolCalls} failed) · tokens ${m.tokens.total ?? '?'} · cost ${m.costUsd ?? '?'} USD · files read ${m.filesRead}, edited ${m.filesEdited}`,
  ];
  d.turns.forEach((t, i) => {
    out.push(
      '',
      `## turn ${i + 1}${t.interrupted ? ' (interrupted by the developer)' : ''}`,
    );
    out.push(`developer: ${clip(t.prompt, 2000)}`);
    t.steps.forEach((s, j) => {
      const who = s.subagent ? ' [subagent]' : '';
      out.push(
        `${j + 1}. ${s.tool}${who}: ${s.input}${s.ok ? '' : `\n   FAILED: ${s.error}`}`,
      );
    });
  });
  const text = out.join('\n');
  return text.length > maxChars
    ? text.slice(0, maxChars) + '\n… (truncated)'
    : text;
}
