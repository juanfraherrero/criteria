import { Activity, ChevronRight, User, Bot } from 'lucide';
import type { EventView } from '../src/viewer/viewer.service.js';
import type { Workspace } from '../src/criteria/workspace.js';
import type { GraphMotion } from './motion.js';
import { activityCounts, sameTurn, type Turn } from './model.js';
import { tracePlayback } from './trace-playback.js';
import { amount, augmentation, el, icon, svg } from './ui.js';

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
  if (turn.advice)
    node('context', 'Prompt augmented', turn.advice).classList.add('injection');
  let lastAction = '';
  let action: HTMLElement | undefined;
  for (const e of turn.steps) {
    if (e.role === 'advice' && e.subagentId) {
      action = undefined;
      node('context', 'Subagent prompt augmented', e.text).classList.add(
        'injection',
      );
    } else if (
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

const clock = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
function message(event: EventView) {
  const user = event.role === 'user';
  const stamp = new Date(event.capturedAt);
  const time = el('time', '', clock.format(stamp));
  time.dateTime = event.capturedAt;
  time.title = stamp.toLocaleString();
  return el(
    'div',
    'trace-message ' + (user ? 'prompt-message' : 'response-message'),
    el(
      'div',
      'turn-author',
      icon(user ? User : Bot),
      el('strong', '', user ? 'User' : 'Assistant'),
      time,
    ),
    el('p', '', event.text),
  );
}

function renderTurn(
  ws: Workspace,
  turn: Turn,
  motion: GraphMotion,
  expanded: boolean,
) {
  const row = el('article', 'trace-turn');
  if (turn.prompt) row.append(message(turn.prompt));
  if (turn.advice) row.append(augmentation(turn.advice));
  if (turn.response) row.append(message(turn.response));
  else if (turn.prompt)
    row.append(el('p', 'missing-response', 'No response recorded.'));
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
      turn.prompt || turn.response ? 'Run activity' : 'Session activity',
      el('small', 'activity-count', counts),
      icon(ChevronRight),
    ),
  );
  // Build the graph only for expanded turns, even on long sessions.
  function showActivity() {
    if (activity.open && activity.childElementCount === 1)
      activity.append(timeline(ws, turn, motion));
  }
  activity.ontoggle = showActivity;
  activity.open = expanded;
  showActivity();
  row.append(activity);
  return row;
}

export function traceView(ws: Workspace, motion: GraphMotion) {
  const element = el('div', 'trace-page');
  const rows = new Map<string, { turn: Turn; row: HTMLElement }>();
  function update(turns: Turn[]) {
    if (!turns.length) {
      rows.clear();
      element.replaceChildren(el('p', 'empty', 'No events recorded.'));
      return;
    }
    element.querySelector('.empty')?.remove();
    const remaining = new Set(rows.keys());
    for (const [index, turn] of turns.entries()) {
      remaining.delete(turn.key);
      let item = rows.get(turn.key);
      if (!item || !sameTurn(item.turn, turn)) {
        const expanded = !!item?.row.querySelector('.run-activity[open]');
        const row = renderTurn(ws, turn, motion, expanded);
        if (item?.row.querySelector('.augmentation:not([open])'))
          row.querySelector('.augmentation')?.removeAttribute('open');
        item?.row.replaceWith(row);
        item = { turn, row };
        rows.set(turn.key, item);
      }
      if (element.children[index] !== item.row)
        element.insertBefore(item.row, element.children[index] ?? null);
    }
    for (const key of remaining) {
      rows.get(key)!.row.remove();
      rows.delete(key);
    }
  }
  return { element, update };
}
