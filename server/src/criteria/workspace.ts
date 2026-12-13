import type { Reading } from '../analysis/usage.js';
import type { SessionView, EventView } from '../viewer/viewer.service.js';

export const stages = [
  'Backlog',
  'To do',
  'In progress',
  'Waiting approval',
  'Testing',
  'Done',
] as const;
export type Stage = (typeof stages)[number] | 'Closed' | 'Unlinked';
export interface Attempt {
  id: string;
  branch: string;
  outcome: string;
  category?: string | null;
  categorySource?: string | null;
  pr: {
    number: number;
    title: string | null;
    state: string | null;
    url?: string | null;
    files?: number;
    additions?: number;
    deletions?: number;
  } | null;
  intent: string | null;
  metrics: {
    tokens?: { total?: number | null };
    costUsd?: number | null;
    costSource?: 'reported' | 'estimated' | null;
    prompts?: number;
    durationMs?: number;
    failedToolCalls?: number;
    interruptions?: number;
    filesEdited?: number;
    filesRead?: number;
    subagents?: number;
    toolCalls?: number;
    model?: string | null;
  } | null;
  sessions: (Pick<SessionView, 'id' | 'externalId' | 'agent' | 'startedAt'> & {
    subagentId?: string | null; // only this subagent's events are the attempt's
    usage?: Reading;
  })[];
}

export interface Feature {
  repo: string;
  attempts: Attempt[];
  code: string;
  title: string;
  stage: Stage;
  description: string;
  finding: string;
  recorded: {
    label: string;
    tokens: number | null;
    costUsd: number | null;
    toolCalls: number | null;
    models: string[];
  };
}
export interface Developer {
  name: string;
  initials: string;
  color: string;
}
export interface Agent {
  name: string;
  owner: string;
  harness: string;
}
export interface Credit {
  agent: string;
  parent: string | null;
}
export interface Trace {
  id: string;
  title: string;
  featureCode: string;
  session: { events: number; subagents: number; startedAt: string };
  credits: Credit[];
  events: EventView[];
}
export interface Workspace {
  repos: string[];
  recent: SessionView[];
  features: Feature[];
  developers: Record<string, Developer>;
  agents: Record<string, Agent>;
  traces: Trace[];
}
