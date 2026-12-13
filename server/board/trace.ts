import { picker } from './picker.js';
import { Activity, ChevronRight, MessageSquare, TextQuote } from 'lucide';
import type { Workspace } from '../src/criteria/workspace.js';
import type { GraphMotion } from './motion.js';
import { activityCounts, type Turn } from './model.js';
import { tracePlayback } from './trace-playback.js';
import { amount, el, icon, svg } from './ui.js';

function timeline(ws: Workspace, turn: Turn, motion: GraphMotion) {
  const graph = el('ol', 'trace-graph');
  function node(domain: 'prompt' | 'context', label: string, text: string) {
    const box = el(
      'div',
      'trace-node',
      el('strong', '', label),
      el('p', '', text),
    );
    const previous = graph.lastElementChild;
    if (previous) {
      const start = previous.classList.contains('prompt') ? 75 : 25;
      const end = domain === 'prompt' ? 75 : 25;
      const edge = svg('svg', {
        class: 'flow-edge',
        viewBox: '0 0 100 28',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
      });
      edge.append(
        svg('path', {
          d: 'M ' + start + ' 0 V 14 H ' + end + ' V 28',
          'vector-effect': 'non-scaling-stroke',
        }),
      );
      previous.append(edge);
    }
    graph.append(el('li', 'flow-step ' + domain, box));
    return box;
  }
  if (turn.prompt) node('prompt', 'Prompt', turn.prompt.text);
  let lastAction = '';
  let action: HTMLElement | undefined;
  for (const e of turn.steps) {
    if (
      (e.role === 'subagent' && e.type === 'SubagentStart') ||
      (e.role === 'tool' && !e.subagentId)
    ) {
      const kind = e.subagentId ? 'Subagents' : 'Tool calls';
      if (!action || kind !== lastAction) {
        action = node('context', 'Action', kind);
        lastAction = kind;
      }
      const branch = el(
        'details',
        'branch',
        el(
          'summary',
          '',
          e.subagentId
            ? (ws.agents[e.subagentId]?.name ?? e.subagentId)
            : e.text,
        ),
      );
      if (e.subagentId) {
        const child = turn.steps.filter(
          (item) =>
            item.subagentId === e.subagentId &&
            (item.role === 'tool' || item.type === 'SubagentStop'),
        );
        branch.append(...child.map((item) => el('p', '', item.text)));
      } else {
        const result = turn.steps.find(
          (item) => item.callId === e.callId && item.role === 'result',
        );
        branch.append(
          el('small', 'code', e.callId ?? ''),
          el('p', '', result?.text ?? 'No result recorded.'),
        );
      }
      action.append(branch);
    } else if (
      !e.subagentId &&
      (e.role === 'system' || e.role === 'reasoning')
    ) {
      action = undefined;
      node(
        'context',
        e.role === 'system' ? 'System context' : 'Work summary',
        e.text,
      );
    }
  }
  if (turn.response) node('prompt', 'Outcome', turn.response.text);
  return el('div', 'timeline', ...tracePlayback(graph, motion), graph);
}

export function traceView(
  ws: Workspace,
  turns: Turn[],
  motion: GraphMotion,
  previous?: string,
) {
  const page = el('div', 'trace-page');
  if (!turns.length) {
    page.append(el('p', 'empty', 'No events recorded.'));
    return page;
  }
  const surface = el('div', 'trace-surface');
  const initial =
    previous && turns[Number(previous)]
      ? Number(previous)
      : Math.max(
          0,
          turns.findIndex((t) => t.prompt),
        );
  if (turns.length > 1) {
    const options = turns.map((_, i) => ({
      label: 'Turn ' + (i + 1) + ' of ' + turns.length,
      value: String(i),
    }));
    const pick = picker('Trace turn', options, String(initial), (value) =>
      show(turns[Number(value)]),
    );
    pick.classList.add('turn-select');
    page.append(pick);
  }
  show(turns[initial]);
  page.append(surface);
  return page;
  function show(turn: Turn) {
    const { calls, subagents } = activityCounts(turn.steps);
    const counts = [
      calls ? amount(calls, 'tool call') : '',
      subagents ? amount(subagents, 'sub-agent') : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const activity = el(
      'details',
      'run-activity',
      el(
        'summary',
        '',
        icon(Activity),
        el('strong', '', 'Run activity'),
        el('small', 'activity-count', counts),
        icon(ChevronRight),
      ),
      timeline(ws, turn, motion),
    );
    surface.replaceChildren(
      el(
        'section',
        'trace-message prompt-message',
        el('h2', '', icon(MessageSquare), 'User prompt'),
        el('p', '', turn.prompt?.text ?? 'No prompt recorded.'),
      ),
      el(
        'section',
        'trace-message response-message',
        el('h2', '', icon(TextQuote), 'Assistant response'),
        el('p', '', turn.response?.text ?? 'No response recorded.'),
      ),
      activity,
    );
  }
}
