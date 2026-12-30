// The trace store. docs/storage-design.md explains each table and why it looks
// like this. Changing a table means a new migration (npm run db:generate), never
// editing one that was already applied.
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const data = () => jsonb('data').notNull().default({});

// The tenant: everything below belongs to one organization
// (docs/organizations.md). Servers that recorded before organizations keep
// that data in one named 'default'; it's an organization like any other.
export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(), // url-safe handle: acme
  // GitHub owners (orgs or users) whose repositories this organization claims
  // when its members record a session in them. Empty: any owner no other
  // organization lists.
  githubOwners: text('github_owners').array().notNull().default([]),
  createdAt: createdAt(),
  data: data(),
});

// A person (or a bot) that signs in to the UI and owns API tokens.
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  login: text('login').notNull().unique(), // the GitHub login when from GitHub
  name: text('name'),
  email: text('email'),
  githubId: bigint('github_id', { mode: 'number' }).unique(),
  createdAt: createdAt(),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
  data: data(),
});

// Who belongs to which organization, and with what role.
export const memberships = pgTable(
  'memberships',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'), // owner | admin | member
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.userId] }),
    index('memberships_user').on(t.userId),
  ],
);

// A personal API token: what `criteria` sends as its bearer token. Only its
// SHA-256 is stored; the token itself is shown once (docs/organizations.md).
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(), // laptop, ci, …
    tokenHash: text('token_hash').notNull().unique(), // sha256 hex
    prefix: text('prefix').notNull(), // first characters, to recognise it
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('api_tokens_user').on(t.userId)],
);

// `criteria login`: a device asks for a code, a signed-in person approves it
// in the browser, the device then picks up a new API token once.
export const deviceCodes = pgTable('device_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  deviceCodeHash: text('device_code_hash').notNull().unique(), // sha256 hex
  userCode: text('user_code').notNull().unique(), // ABCD-EFGH, typed by a person
  clientName: text('client_name').notNull(), // the device's host name
  status: text('status').notNull().default('pending'), // pending | approved | denied | used
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  organizationId: uuid('organization_id').references(() => organizations.id, {
    onDelete: 'cascade',
  }),
  createdAt: createdAt(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

// A GitHub repository (owner/name) and the one organization that owns its
// data. A repository belongs to at most one organization on a server: the
// derived tables below are keyed by its name.
export const repositories = pgTable(
  'repositories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    fullName: text('full_name').notNull().unique(), // owner/name
    source: text('source').notNull(), // ingest | admin
    createdAt: createdAt(),
    data: data(),
  },
  (t) => [index('repositories_organization').on(t.organizationId)],
);

// Who writes: one Criteria installation on one machine. Registers itself with
// its first batch, in the organization of the token that sent it.
export const installations = pgTable('installations', {
  id: uuid('id').primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  writeTokenHash: text('write_token_hash').unique(), // unused: tokens are api_tokens
  createdAt: createdAt(),
  data: data(), // host, os_user, criteria version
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
    seq: bigint('seq', { mode: 'number' }).notNull(), // assigned by Criteria
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    subagentId: text('subagent_id'), // null = the main agent
    turnId: text('turn_id'),
    callId: text('call_id'),
    source: text('source').notNull(), // claude.hook | claude.transcript | codex.hook | codex.rollout | codex.turn | codex.usage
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
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id),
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
    source: text('source').notNull(), // board | orca | criteria_env | parent …
    data: data(),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.sessionId] })],
);

// Derived tables: computed from events and from GitHub, and recomputed at will.
// Unlike events, the app may update them (docs/storage-design.md#derived-tables).

// A feature is a pull request: merged, closed, or still open. Synced from GitHub.
export const features = pgTable(
  'features',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    repo: text('repo').notNull(), // owner/name
    prNumber: integer('pr_number').notNull(),
    title: text('title').notNull(),
    state: text('state').notNull(), // open | merged | closed
    headBranch: text('head_branch').notNull(),
    mergedAt: timestamp('merged_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    data: data(), // body, url, base/head SHAs, files changed
  },
  (t) => [unique().on(t.repo, t.prNumber)],
);

// Where a session stood in git, as Criteria saw it on SessionStart and on each
// prompt: one row per hook event that carried it. Written at ingest.
export const sessionRefs = pgTable(
  'session_refs',
  {
    installationId: uuid('installation_id').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull(),
    repo: text('repo'), // owner/name
    branch: text('branch'),
    commit: text('commit'),
  },
  (t) => [
    primaryKey({ columns: [t.installationId, t.seq] }),
    foreignKey({
      name: 'session_refs_event_fkey',
      columns: [t.installationId, t.seq],
      foreignColumns: [events.installationId, events.seq],
    }),
    index('session_refs_repo_branch').on(t.repo, t.branch),
    index('session_refs_session').on(t.sessionId),
  ],
);

// One try at a feature: the sessions that worked on one branch of one repo.
// feature_id is null until it's linked to a pull request.
export const attempts = pgTable(
  'attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    repo: text('repo').notNull(), // owner/name
    branch: text('branch').notNull(),
    featureId: uuid('feature_id').references(() => features.id),
    outcome: text('outcome').notNull(), // merged | closed | abandoned | in_progress
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    data: data(), // metrics, category, digest
  },
  (t) => [
    unique().on(t.repo, t.branch),
    index('attempts_feature').on(t.featureId),
  ],
);

export const attemptSessions = pgTable(
  'attempt_sessions',
  {
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id),
  },
  (t) => [primaryKey({ columns: [t.attemptId, t.sessionId] })],
);

// Vectors for similarity search (pgvector): a feature's intent, an insight's
// "when it applies", a prompt. One row per subject and model.
export const EMBEDDING_DIMENSIONS = 1024;

export const embeddings = pgTable(
  'embeddings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subjectType: text('subject_type').notNull(), // feature | attempt | insight
    subjectId: uuid('subject_id').notNull(),
    // What the vector is for: attempt (intent + first prompt, searched by
    // advise), task (intent + PR text, grouped by the pipeline), later insight.
    kind: text('kind').notNull().default('attempt'),
    model: text('model').notNull(),
    text: text('text').notNull(), // the exact text that was embedded
    embedding: vector('embedding', {
      dimensions: EMBEDDING_DIMENSIONS,
    }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.subjectType, t.subjectId, t.model, t.kind),
    index('embeddings_cosine').using(
      'hnsw',
      t.embedding.op('vector_cosine_ops'),
    ),
  ],
);

// The LLM's reading of one attempt (category, elements of the first prompt,
// what arrived late), per prompt version: a new version re-analyses.
export const attemptAnalyses = pgTable(
  'attempt_analyses',
  {
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    promptVersion: text('prompt_version').notNull(),
    model: text('model').notNull(),
    category: text('category').notNull(),
    output: jsonb('output').notNull(),
    usage: jsonb('usage').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.attemptId, t.promptVersion] })],
);

// What the agent should know before it starts, per repo and category. A new
// synthesis deactivates the previous insights of its category.
export const insights = pgTable(
  'insights',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    repo: text('repo').notNull(),
    category: text('category').notNull(),
    kind: text('kind').notNull(), // repo | intent
    text: text('text').notNull(),
    appliesWhen: text('applies_when').notNull(),
    evidence: jsonb('evidence').notNull(),
    savings: text('savings').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    // The insight pipeline's columns (docs/insight-pipeline.md); today's rows
    // are `legacy`.
    nodeId: text('node_id'), // the group it came from
    source: text('source').notNull().default('legacy'), // legacy | friction | pattern | contrast
    deliverKind: text('deliver_kind'), // fact | ask | playbook | done
    steps: jsonb('steps'),
    evidenceCount: integer('evidence_count').notNull().default(0),
    savingUsd: doublePrecision('saving_usd'),
  },
  (t) => [index('insights_repo_category').on(t.repo, t.category, t.active)],
);

// Every answer of POST /v1/advise: what was injected into a prompt and why.
export const adviceLog = pgTable(
  'advice_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    repo: text('repo'),
    branch: text('branch'),
    agent: text('agent').notNull(),
    sessionId: text('session_id').notNull(), // the agent's session_id
    prompt: text('prompt').notNull(),
    category: text('category'),
    similarity: doublePrecision('similarity'),
    insightIds: jsonb('insight_ids').notNull().default([]),
    injected: boolean('injected').notNull(),
    reason: text('reason').notNull(), // injected | no repo | no match | no insights | …
    latencyMs: doublePrecision('latency_ms').notNull(),
    createdAt: createdAt(),
    // Stage D (docs/insight-pipeline.md): what was injected, exactly, and where
    // it came from. An eval "with" replay copies the original's block.
    block: text('block'), // the exact text returned ('' or null: none)
    nodeId: text('node_id'), // the group the walk ended at (no FK: groups are recomputed)
    fit: text('fit'), // strong | weak | none
    kinds: jsonb('kinds').notNull().default([]), // deliver kinds in the block
    mode: text('mode'), // ask | assume
    intent: text('intent'), // the one-sentence intent that was embedded
  },
  (t) => [
    index('advice_log_repo').on(t.repo, t.createdAt),
    index('advice_log_session').on(t.sessionId),
  ],
);

// Results of with/without comparisons: the same task and prompt run by an
// agent with Criteria's advice and without it (docs: plan.md → Fase 7).
export const replayRuns = pgTable(
  'replay_runs',
  {
    repo: text('repo').notNull(),
    experiment: text('experiment').notNull(), // e.g. opus-2026-12-13
    task: text('task').notNull(), // the issue or task id
    side: text('side').notNull(), // with | without
    run: integer('run').notNull(),
    model: text('model').notNull(),
    prompt: text('prompt').notNull(),
    sessionId: text('session_id'), // the agent's session_id
    costUsd: doublePrecision('cost_usd'),
    turns: integer('turns'),
    durationS: doublePrecision('duration_s'),
    checkPassed: boolean('check_passed').notNull(),
    patchLines: integer('patch_lines').notNull(),
    // How good the result is, beyond make check: hidden acceptance tests,
    // whether the agent's tests run, a blind judge's verdict (all optional).
    evaluation: jsonb('evaluation'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.repo, t.experiment, t.task, t.side, t.run] }),
  ],
);

// Stage B of the insight pipeline (docs/insight-pipeline.md): a tree of groups
// per repo and category, rebuilt from the task vectors. Node ids survive a
// rebuild (inheritIds), so insights can point at them.
export const groups = pgTable(
  'groups',
  {
    id: text('id').primaryKey(),
    repo: text('repo').notNull(),
    category: text('category').notNull(),
    parentId: text('parent_id').references((): AnyPgColumn => groups.id, {
      onDelete: 'cascade',
    }),
    depth: integer('depth').notNull(), // the root of a category is 0
    centroid: vector('centroid', {
      dimensions: EMBEDDING_DIMENSIONS,
    }).notNull(),
    members: integer('members').notNull(),
    name: text('name'),
    noFit: jsonb('no_fit').notNull().default([]), // attempt ids that fit no child
    version: integer('version').notNull(),
    // Hash of the members and their analyses at the last extraction (stage C);
    // equal now means nothing to extract again.
    extractHash: text('extract_hash'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('groups_repo_category').on(t.repo, t.category)],
);

// An attempt is a member of every node on its path.
export const groupMembers = pgTable(
  'group_members',
  {
    groupId: text('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.attemptId] }),
    index('group_members_attempt').on(t.attemptId),
  ],
);

// The softmax classifier that labels attempts by category (TnT-LLM), per repo.
export const categoryModels = pgTable('category_models', {
  repo: text('repo').primaryKey(),
  model: jsonb('model').notNull(),
  labels: jsonb('labels').notNull(),
  unsureRate: doublePrecision('unsure_rate').notNull(),
  trainedAt: timestamp('trained_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Live notes (docs/live-notes.md): what agents write while they work, for the
// agents working in parallel. `rev` comes from one sequence and is bumped on
// every change, so clients pull by cursor (votes and refutations included).
export const notesRev = pgSequence('notes_rev_seq');

export const notes = pgTable(
  'notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    repo: text('repo').notNull(),
    clientId: text('client_id').notNull().unique(), // the writer's id: idempotency
    swarm: text('swarm'),
    // The machine and the agent session that wrote it. Not a foreign key:
    // a note may arrive before the installation's first batch.
    installationId: uuid('installation_id').notNull(),
    sessionExternal: text('session_external').notNull(),
    agent: text('agent').notNull(),
    authorId: uuid('author_id').references(() => users.id),
    kind: text('kind').notNull(), // pitfall | fix | fact | warning
    text: text('text').notNull(),
    normalized: text('normalized').notNull(), // for spotting duplicates
    files: text('files').array().notNull().default([]),
    commit: text('commit'),
    branch: text('branch'),
    scope: text('scope').notNull(), // swarm | repo
    confirmations: integer('confirmations').notNull().default(0),
    refutations: integer('refutations').notNull().default(0),
    rediscoveries: integer('rediscoveries').notNull().default(0),
    status: text('status').notNull().default('active'), // active | refuted
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    rev: bigint('rev', { mode: 'number' })
      .notNull()
      .default(sql`nextval('notes_rev_seq')`),
  },
  (t) => [
    index('notes_repo_rev').on(t.repo, t.rev),
    index('notes_repo_normalized').on(t.repo, t.normalized),
    index('notes_repo_session').on(t.repo, t.sessionExternal),
  ],
);

// One vote per session and note (a merged rewrite counts as a confirmation).
export const noteVotes = pgTable(
  'note_votes',
  {
    noteId: uuid('note_id')
      .notNull()
      .references(() => notes.id),
    voter: text('voter').notNull(), // installation:session
    vote: text('vote').notNull(), // confirm | refute
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.noteId, t.voter] })],
);

// What was shown to which session: rediscoveries are merges from sessions
// that weren't shown the note.
export const noteDeliveries = pgTable(
  'note_deliveries',
  {
    noteId: uuid('note_id')
      .notNull()
      .references(() => notes.id),
    installationId: uuid('installation_id').notNull(),
    sessionExternal: text('session_external').notNull(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.noteId, t.installationId, t.sessionExternal],
    }),
    index('note_deliveries_session').on(t.noteId, t.sessionExternal),
  ],
);
