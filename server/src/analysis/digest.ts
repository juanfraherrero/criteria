// The digest of an attempt: what the developer asked, what the agent did
// (each tool call, OK or failed) and what it cost. Built from Claude Code
// transcript lines, without an LLM. Pure: events in, digest out. The text
// rendering is what the LLM steps read instead of the raw trace.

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
    total: number;
  };
  tokensBeforeFirstEdit: number | null; // null: never edited
  costUsd: number | null; // from Claude's own cost-state lines; null when none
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

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0;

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
  const sessions = new Set<string>();
  const subagents = new Set<string>();
  const costBySession = new Map<string, number>();
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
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
    if (e.source !== 'claude.transcript') continue;
    sessions.add(e.sessionId);
    if (e.subagentId) subagents.add(e.subagentId);
    first ??= e.capturedAt;
    last = e.capturedAt;
    const line = obj(e.data);
    const cwd = str(line.cwd);

    if (e.type === 'cost-state') {
      const cost = num(line.totalCostUSD);
      costBySession.set(
        e.sessionId,
        Math.max(costBySession.get(e.sessionId) ?? 0, cost),
      );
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
        const u = obj(message.usage);
        tokens.input += num(u.input_tokens);
        tokens.output += num(u.output_tokens);
        tokens.cacheRead += num(u.cache_read_input_tokens);
        tokens.cacheWrite += num(u.cache_creation_input_tokens);
        tokens.total =
          tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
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
          tokensBeforeFirstEdit ??= tokens.total;
        }
      }
    }
  }

  const costs = [...costBySession.values()];
  return {
    turns: turns.filter((t) => t.at || t.steps.length),
    metrics: {
      sessions: sessions.size,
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
      costUsd: costs.length
        ? Math.round(costs.reduce((a, b) => a + b, 0) * 10_000) / 10_000
        : null,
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
    `sessions ${m.sessions} · prompts ${m.prompts} · interruptions ${m.interruptions} · tool calls ${m.toolCalls} (${m.failedToolCalls} failed) · tokens ${m.tokens.total} · cost ${m.costUsd ?? '?'} USD · files read ${m.filesRead}, edited ${m.filesEdited}`,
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
