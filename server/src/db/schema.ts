// The trace store. docs/storage-design.md explains each table and why it looks
// like this. Changing a table means a new migration (npm run db:generate), never
// editing one that was already applied.
import {
  type AnyPgColumn,
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const data = () => jsonb('data').notNull().default({});

// Owner of the data. One row in the POC, 'default', seeded by a migration.
export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

// Who writes: one thought on one machine. Registers itself.
export const installations = pgTable('installations', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id),
  writeTokenHash: text('write_token_hash').unique(), // null in the POC: no auth
  createdAt: createdAt(),
  data: data(), // host, os_user, thought version
});

// One Claude Code or Codex session, subagents included. The unit of a trace.
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey(), // uuid v5 of installation + agent + external_id
    installationId: uuid('installation_id')
      .notNull()
      .references(() => installations.id),
    agent: text('agent').notNull(), // claude | codex | …
    externalId: text('external_id').notNull(), // the agent's session_id
    parentSessionId: uuid('parent_session_id').references(
      (): AnyPgColumn => sessions.id,
    ),
    parentCallId: text('parent_call_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    data: data(), // model, cwd, branch, environment context
  },
  (t) => [unique().on(t.installationId, t.agent, t.externalId)],
);

// The log. Append only: writers insert, nobody updates or deletes.
export const events = pgTable(
  'events',
  {
    installationId: uuid('installation_id')
      .notNull()
      .references(() => installations.id),
    seq: bigint('seq', { mode: 'number' }).notNull(), // assigned by thought
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    subagentId: text('subagent_id'), // null = the main agent
    turnId: text('turn_id'),
    callId: text('call_id'),
    source: text('source').notNull(), // claude.hook | claude.transcript | codex.hook | codex.rollout | codex.turn
    type: text('type').notNull(),
    version: integer('version').notNull(),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    data: jsonb('data').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.installationId, t.seq] }),
    index('events_session_captured').on(t.sessionId, t.capturedAt),
  ],
);

// Phase 4: empty for now. Filled by whoever knows the channel (Board, Orca, …).
export const channels = pgTable('channels', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id),
  name: text('name'),
  createdAt: createdAt(),
  data: data(),
});

export const channelSessions = pgTable(
  'channel_sessions',
  {
    channelId: uuid('channel_id')
      .notNull()
      .references(() => channels.id),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    source: text('source').notNull(), // board | orca | thought_env | parent …
    data: data(),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.sessionId] })],
);
