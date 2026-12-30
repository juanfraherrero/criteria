# The insight pipeline

How Criteria turns recorded traces into advice for the next session, and how it
proves the advice helps. Each stage is a folder under `server/src/pipeline/`
with a **pure core** (plain functions, no I/O, unit-tested) and, where it needs
them, a thin service and repository. A stage can be replaced without touching
the others as long as its types hold.

```
traces ─► A. attempts ─► B. group ─► C. extract ─► D. deliver ─► E. measure
          (analysis/)    (grouping/)  (extract/)    (deliver/)    (eval)
```

## A. Attempts (exists: `src/analysis/`)

GitHub sync turns pull requests into features and the sessions on each branch
into attempts. `digest.ts` turns an attempt's transcript into turns, steps and
metrics. Haiku analyses each attempt: intent, category, prompt elements, late
facts.

**Cost.** Each session contributes its highest cumulative USD total once.
Claude reports `totalCostUSD`. Codex reports `nativeUsageUsdMicros` in
[`codex.usage` events](ingest-api.md#payload-per-source-an-invalid-event-is-rejected-alone).
Divide that value by 1,000,000 for dollars. If all sessions report a total,
`metrics.costSource` is `reported`. For a Codex session without a USD reading,
analysis can estimate cost from rollout tokens and `analysis/pricing.ts`.
Any estimated part makes the attempt total `estimated`. If any session
has neither a reading nor an estimate, the cost stays unknown. The viewer's
reported cost excludes estimates.

**Codex steps.** Codex steps are read through
`analysis/codex.ts`: `shell` / `exec_command` JSON arguments become the shell
line (same chain splitting and noise rules as Claude's `Bash`) and
`apply_patch` becomes one `edit <path>` per file in the patch. Existing
attempts get the cost at the next sync.

## B. Group: a tree per repository (`pipeline/grouping/`)

- **Category (TnT-LLM).** An LLM writes the category list from a sample and
  labels a sample with it. A classifier on the embeddings
  (`classifier.ts`, softmax regression) labels everything else. Haiku is only
  the fallback when the classifier is unsure.
- **Inside each category, bisecting k-means** (`kmeans.ts`, `tree.ts`):
  - a node splits in two while it is large enough and the halves are tighter;
  - new attempts are inserted online by walking down the closer centroid.
- **Alarms (signals of new kinds of work):**
  - the classifier is unsure about many attempts → a new task type;
  - an attempt fits no child → it goes to the node's "no fit" bucket.
- **Linear cost:**
  - inserting an attempt costs one comparison per child per level;
  - the tree is rebuilt nightly without an LLM, and each new node keeps the
    id of the old node it shares the most members with.

## C. Extract: three questions per node (`pipeline/extract/`)

**Wired:** `extract.service.ts` runs it per node, deepest first, after grouping in `POST /v1/analysis/pipeline` or alone with `POST /v1/analysis/pipeline/extract {repo, minCount?, similarityThreshold?}` (both endpoints take `force`, which ignores `extract_hash` and redoes every node, `similarityThreshold` (0.5-0.95, default 0.7; a non-default value is part of the node's hash) and `minCount`, default 10: the same-complexity attempts a level needs for an expected cost; the repo level falls back to `min(3, minCount)` so a small repo still rates its attempts); a node whose members and analyses are unchanged (`groups.extract_hash`) is skipped.

- **Friction (`friction.ts`): what did it cost?**
  - The signals are a developer correction, a failed tool followed by a change
    of course, exploration before the first useful edit, and redone work.
  - An LLM keeps a fact only if it could have been known at the start.
  - A fact that recurs in 2 or more sessions becomes an insight.
  - **Same fact, different key.** The LLM invents its own `key` on every
    call, so keys alone almost never recur. Facts are grouped by meaning
    (`similarity.ts`, pure): the exact normalised key first, then the fact
    texts embedded with the same Voyage embedder as grouping and merged
    greedily at cosine >= 0.7 (`SIMILARITY_THRESHOLD`, configurable). The cluster's most
    central text is the insight text and its distinct sessions are the
    count. Without an embedder (or if it fails) only exact keys match.
  - **LLM canonicalisation.** After the embedding clusters, one Haiku call per node (`canonicalSchema` in `prompts.ts`, at most 80 cluster representatives) returns groups of indices that are the same advice, and `mergeClusters` (`similarity.ts`, pure) merges them. If the call fails the embedding clusters stay. Same pass for contrast differences (the side that has it is part of the text, so opposites do not merge).
- **Pattern (`pattern.ts`): what repeats?**
  - Uses the node's good attempts, with each step normalised to action + target.
  - Aligns the step sequences (longest common subsequence) into a playbook and
    a definition of done.
- **Contrast (`contrast.ts`): what made the difference?**
  - Each attempt is labelled good, costly or failed by its efficiency index.
  - **Task key.** Each pull request body's closing keywords (`closes #n`, `fixes`, `resolves`, same repository) are stored in `features.data.closes`. Attempts group by `issue:<first closed issue>`, else `pr:<n>`, so the winner and the losers of one issue, each with its own PR, pair up.
  - Pairs: same-task winner vs losers first, then each good attempt vs its
    closest bad twin. A merged attempt with no cost (no index) still counts
    as the winner of same-feature pairs, because it beat the closed ones on
    outcome; twins still need an index. The cap of 20 pairs per node is
    spread round-robin across features (`selectPairs`), same-feature first.
  - An LLM attributes each pair's gap to the initial context, an agent
    decision, verification or chance.
  - A difference becomes an insight when it recurs in 3 or more pairs, always
    in the same direction. Differences are grouped like friction facts (key,
    then meaning by embedding); a pair counts once per cluster.
- **Diagnostics.** Each node of the `extract` result carries `diagnostics`:
  signals found and sent to the LLM, facts kept as knowable at the start,
  fact clusters (`factClusters`, and `factClustersAfterLlm` after the LLM merge), attempts rated (good, costly, failed, null-cost), pairs built
  (same-feature, twin) and analysed, differences that are not chance and
  their clusters (`differenceClusters`, `differenceClustersAfterLlm`). They show which step starves a node of insights.
- **Complexity and efficiency (`pipeline/complexity/`):**
  - a deterministic complexity score per task;
  - efficiency index = cost / median cost of that complexity, the median taken
    from the smallest level with enough attempts (node → parent → category → repo).
- **Step noise:** a shell line is split on `&&`, `||`, `;` and pipes and every
  command is a step; read-only commands (`grep`, `head`, `git status`, …) and
  consecutive repeats are dropped; the done list prefers `run` steps (the
  verification) from the last 5 steps.

Every insight carries its evidence (attempts and steps), the node it came from,
its kind (`fact`, `ask`, `playbook`, `done`) and an estimated saving.

## D. Deliver: the session's first prompt only (`pipeline/deliver/`)

- **Live path:**
  1. Haiku turns the prompt into an intent.
  2. The intent is embedded.
  3. The walk goes down the tree to the deepest node with enough evidence.
- **What is injected depends on the fit (`block.ts`; strong from cosine 0.5, weak from 0.35, `ADVISE_FIT_STRONG` / `ADVISE_FIT_WEAK`):**
  - strong fit → facts, playbook, done list and questions;
  - weak fit → repo facts and the done list;
  - no fit → nothing about the task.
- **Category insights stay.** The node's insights are delivered together with
  the category's active legacy ones; a repo with a tree does not lose them.
- **Questions:**
  - by default they tell the agent to ask the developer before starting;
  - `CRITERIA_ADVISE_MODE=assume` (headless runs, shadows) tells it to assume
    the most reasonable answer and say so.
- **Later prompts get nothing.** What the developer adds later is the clean
  signal of what was missing.
- **Logging:** `advice_log` keeps the exact block injected, its node, the fit
  and each insight's kind.

## E. Measure and show

- **Shadows:**
  - start from the merged feature's base commit and its first prompt;
  - run with and without the exact block the real session got;
  - the agent is Sonnet in both sides, in `assume` mode, marked
    `CRITERIA_EVAL_OF` so they never feed stage C.
- **Quality:**
  - the merged PR's own tests are applied as hidden tests;
  - a blind pairwise judge compares the results;
  - the efficiency index.
- **Where shadows run:** locally first (`criteria eval`); later on the server,
  in an isolated container per run.
- **The workspace shows:**
  - cost per success, with and without Criteria;
  - the efficiency index;
  - each feature's side-by-side replay;
  - each insight's lift and violations.

## Without API keys

A server with no `ANTHROPIC_API_KEY` and no `VOYAGE_API_KEY` (the default
for `criteria up`) still produces insights. The model calls go to the
developer's own agent, and the steps that need embeddings work without them.

```mermaid
sequenceDiagram
  participant CLI as criteria analyze (developer's machine)
  participant API as Criteria API (no keys)
  participant Agent as claude -p / codex exec
  CLI->>API: GET /v1/analysis/harness → {model: "harness", embeddings: false}
  CLI->>API: POST /v1/analysis/insights (stage A)
  loop each model call the stage makes
    API-->>CLI: POST /v1/analysis/harness/next → job {model, system, prompt, schema}
    CLI->>Agent: prompt + JSON Schema, no tools, empty temp dir, CRITERIA_RECORD=0
    Agent-->>CLI: JSON answer
    CLI->>API: POST /v1/analysis/harness/jobs/:id {output}
    Note over API: checked against the schema: 422 + issues → the CLI asks again
  end
  API-->>CLI: the stage's result
```

- **The model.** `ANALYSIS_LLM` is Anthropic with a key, else the broker
  (`server/src/analysis/broker.ts`). Each call becomes a job of the
  organization that made the request. A member's `criteria analyze` takes
  it, runs it, and returns the answer. The stages can't tell the difference.
  - Jobs never cross organizations.
  - A call fails at once with `NoModelError` (503) when no harness polled in
    the last minute.
  - While its workers are busy, the CLI keeps polling `GET /v1/analysis/harness`
    as a heartbeat.
  - Each job gets 10 minutes. `--workers` sets how many run at once (default
    3).
- **The agent** (`internal/harness`): `claude` first, else `codex`;
  `CRITERIA_HARNESS` chooses.
  - Claude runs as `claude -p --json-schema … --tools "" --model haiku|sonnet`.
  - Codex runs as `codex exec --sandbox read-only`, with the schema in the
    prompt.
  - It runs in an empty temporary directory, with `CRITERIA_RECORD=0`, so its
    hooks record nothing.
  - It spends the developer's own subscription, and the prompts hold the
    analysed sessions, as with an API key.
- **B without embeddings:** one group per category, as stage A labelled it.
  There's no classifier or tree, and the centroid is all zeros. Groups keep
  their id and name while their members don't change. The next run with a
  Voyage key builds the real tree.
- **C without embeddings:** facts are merged by exact key only
  (`similarity.ts`).
- **D without embeddings:** the group is picked by words, not by embedding
  (`advise.lexical.ts`). The prompt is compared with each group's name,
  category and insights, including its category's synthesis insights. A
  match needs at least 2 shared words and 15 % of the prompt's words. It is
  always a **weak** fit, and no model is called on the hot path.
- **Not covered:** analysis runs started from the UI (Engine) have no harness
  and answer 503 without a key.
