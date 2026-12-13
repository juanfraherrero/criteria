import { address } from './routes.js';
import type {
  Feature,
  Stage,
  Workspace,
  Attempt,
} from '../src/criteria/workspace.js';
import type { SessionView } from '../src/viewer/viewer.service.js';
import { Eye, EyeOff } from 'lucide';
import { el, icon } from './ui.js';

const unlinked = 'unlinked';
function stageOf(value: string): Stage {
  if (value === 'merged') return 'Done';
  if (value === 'closed') return 'Closed';
  return 'In progress';
}

// Attempts are branch-level observed work. Multiple attempts can belong to one PR.
export function fromViewer(
  repos: { repo: string; attempts: Attempt[] }[],
  recent: SessionView[],
): Workspace {
  const ws: Workspace = {
    repos: repos.map(({ repo }) => repo),
    recent,
    features: [],
    traces: [],
    agents: {},
    developers: {},
  };
  const sessions = new Map(recent.map((s) => [s.id, s]));
  const linked = new Set<string>();
  const byFeature = new Map<
    string,
    { feature: Feature; sessionIds: Set<string> }
  >();
  function addSession(feature: Feature, s: Attempt['sessions'][number]) {
    const meta = sessions.get(s.id);
    const owner = 'account:' + JSON.stringify([meta?.host, meta?.osUser]);
    const name = meta?.osUser || 'Unknown owner';
    const agent = 'agent:' + JSON.stringify([owner, s.agent]);
    const harness =
      s.agent === 'claude'
        ? 'Claude Code'
        : s.agent === 'codex'
          ? 'Codex'
          : s.agent;
    ws.developers[owner] = {
      name,
      initials: name.slice(0, 2).toUpperCase(),
      color: 'mint',
    };
    ws.agents[agent] = {
      name: harness,
      owner,
      harness,
    };
    ws.traces.push({
      id: s.id,
      featureCode: feature.code,
      title: meta?.firstPrompt || harness + ' session',
      events: [],
      session: {
        events: meta?.events ?? 0,
        subagents: meta?.subagents ?? 0,
        startedAt: s.startedAt,
      },
      credits: [{ agent, parent: null }],
    });
  }
  for (const { repo, attempts } of repos)
    for (const a of attempts) {
      const code = a.pr ? repo.replace('/', '~') + '~pr-' + a.pr.number : a.id;
      let group = byFeature.get(code);
      if (!group) {
        const feature: Feature = {
          code,
          repo,
          attempts: [],
          title: a.pr?.title || a.branch,
          stage: stageOf(a.pr?.state || a.outcome),
          description: repo + ' · ' + (a.pr ? 'PR #' + a.pr.number : a.branch),
          finding: a.intent || '',

          recorded: {
            label: a.pr ? '#' + a.pr.number : a.branch.split('/').at(-1)!,
            tokens: 0,
            costUsd: 0,
            toolCalls: 0,
            models: [],
          },
        };
        group = { feature, sessionIds: new Set() };
        byFeature.set(code, group);
        ws.features.push(feature);
      }
      group.feature.attempts.push(a);
      const m = group.feature.recorded;
      const sum = (n: number | null, v: number | null | undefined) =>
        n !== null && typeof v === 'number' ? n + v : null;
      m.tokens = sum(m.tokens, a.metrics?.tokens?.total);
      m.toolCalls = sum(m.toolCalls, a.metrics?.toolCalls);
      m.costUsd = sum(m.costUsd, a.metrics?.costUsd);
      if (a.metrics?.model && !m.models.includes(a.metrics.model))
        m.models.push(a.metrics.model);
      for (const session of a.sessions) {
        linked.add(session.id);
        if (!group.sessionIds.has(session.id)) {
          addSession(group.feature, session);
          group.sessionIds.add(session.id);
        }
      }
    }
  const rest = recent.filter((s) => !linked.has(s.id));
  if (rest.length) {
    const feature: Feature = {
      code: unlinked,
      repo: '',
      attempts: [],
      title: 'Unlinked sessions',
      description: 'Recent sessions without a recorded feature link.',
      stage: 'Unlinked',
      finding: '',

      recorded: {
        label: 'Unlinked',
        tokens: null,
        toolCalls: null,
        costUsd: null,
        models: [],
      },
    };
    ws.features.push(feature);
    rest.forEach((s) => addSession(feature, s));
  }
  return ws;
}

export class SignInRequired extends Error {}
export async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(address('api/' + path), {
    cache: 'no-store',
    signal,
  });
  if (response.status === 401) {
    const error = new SignInRequired();
    window.dispatchEvent(new CustomEvent('session-expired', { detail: error }));
    throw error;
  }
  if (!response.ok) throw new Error('Could not read the trace viewer.');
  return response.json() as Promise<T>;
}

// An error response, with its status and parsed body (the Engine's 409 carries
// the running state).
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super('The server answered ' + status);
  }
}

// A POST to the viewer's API (the Engine's actions).
export async function send<T>(
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(address('api/' + path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal,
  });
  if (response.status === 401) {
    const error = new SignInRequired();
    window.dispatchEvent(new CustomEvent('session-expired', { detail: error }));
    throw error;
  }
  if (!response.ok) {
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      data = undefined;
    }
    throw new ApiError(response.status, data);
  }
  return response.json() as Promise<T>;
}

export async function viewerWorkspace() {
  const [repos, sessions] = await Promise.all([
    read<string[]>('repos'),
    read<SessionView[]>('sessions?limit=200'),
  ]);
  const sources = await Promise.all(
    repos.map(async (repo) => ({
      repo,
      attempts: await read<Attempt[]>(
        'features?repo=' + encodeURIComponent(repo),
      ),
    })),
  );
  return fromViewer(sources, sessions);
}

export function signIn(error: unknown, target: HTMLElement) {
  if (!(error instanceof SignInRequired)) return false;
  const header = document.querySelector<HTMLElement>('.topbar')!;
  header.hidden = true;
  target.hidden = false;
  document.querySelector<HTMLElement>('#traces')!.hidden = true;
  for (const dialog of document.querySelectorAll('dialog[open]'))
    (dialog as HTMLDialogElement).close();
  document.querySelector<HTMLElement>('#crumbs')!.hidden = true;
  document.title = 'Sign in to Thought';
  const password = el('input', '');
  password.name = password.id = 'password';
  password.setAttribute('aria-describedby', 'login-err');
  const label = el('label', '', 'Viewer password');
  label.htmlFor = password.id;
  const reveal = el('button', '', icon(Eye));
  reveal.type = 'button';
  reveal.setAttribute('aria-label', 'Show password');
  reveal.onclick = () => {
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    reveal.setAttribute(
      'aria-label',
      visible ? 'Hide password' : 'Show password',
    );
    reveal.replaceChildren(icon(visible ? EyeOff : Eye));
  };
  password.type = 'password';
  password.autocomplete = 'current-password';
  password.required = true;
  const remember = el('input', '');
  remember.type = 'checkbox';
  remember.name = 'rememberMe';
  remember.checked = true;
  const button = el('button', 'primary', 'Sign in');
  const status = el('p', 'secondary');
  status.id = 'login-err';
  status.setAttribute('role', 'alert');
  const form = el(
    'form',
    'viewer-login',
    header.querySelector('.brand-mark')!.cloneNode(true),
    el('h1', '', 'Sign in to Thought'),
    label,
    el('div', 'password-field', password, reveal),
    el('label', 'remember-login', remember, 'Keep me signed in for 30 days'),
    status,
    button,
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    button.disabled = true;
    button.textContent = 'Signing in…';
    status.textContent = '';
    try {
      const result = await fetch(address('login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: password.value,
          rememberMe: remember.checked,
        }),
      });
      if (result.ok) {
        location.reload();
        return;
      }
      status.textContent =
        result.status === 429
          ? 'Too many attempts. Try again in 15 minutes.'
          : result.status === 401
            ? 'Incorrect password. Try again.'
            : 'Sign-in failed. Try again.';
      password.select();
    } catch {
      status.textContent = 'Connection failed. Try again.';
    } finally {
      button.disabled = false;
      button.textContent = 'Sign in';
    }
  };
  target.replaceChildren(form);
  password.focus();
  return true;
}
