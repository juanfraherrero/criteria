import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Llm, LlmError, NoModelError, type Usage } from './llm.js';

// Analysis without an API key (docs/insight-pipeline.md → Without API keys).
// The server has no model of its own, so each model call becomes a job that
// `criteria analyze`, running on a developer's machine, takes, answers with
// that developer's Claude Code or Codex, and returns. The stages don't know:
// they call `structured` as with Anthropic and wait for the answer.
//
// Jobs belong to the organization whose request created them: a member's
// harness only ever sees its own organization's prompts.

// Which organization's request is running (set by the analysis controllers).
const scope = new AsyncLocalStorage<{ organizationId: string }>();

export function asOrganization<T>(
  organizationId: string,
  fn: () => Promise<T>,
): Promise<T> {
  return scope.run({ organizationId }, fn);
}

// A job as the harness gets it.
export interface HarnessJob {
  id: string;
  model: string; // the model the stage asked for; the harness maps it
  system: string;
  prompt: string;
  schema: unknown; // JSON Schema of the answer
}

export interface HarnessAnswer {
  output?: unknown;
  error?: string;
  usage?: { model?: string; inputTokens?: number; outputTokens?: number };
}

export type CompleteResult =
  | { status: 'done' }
  | { status: 'invalid'; issues: string }
  | { status: 'unknown' };

interface Job extends HarnessJob {
  organizationId: string;
  zod: z.ZodType<unknown>;
  resolve: (r: { output: unknown; usage: Usage }) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

// A harness that polled in the last minute is listening.
export const LISTENING_MS = 60_000;
// One model call through a harness: generous, a local agent is slow.
export const JOB_TIMEOUT_MS = 10 * 60_000;

export const NO_KEY =
  'ANTHROPIC_API_KEY is not set: run `criteria analyze`, which answers with your own Claude Code or Codex';

export class LlmBroker implements Llm {
  private readonly jobs = new Map<string, Job>();
  private readonly queue = new Map<string, Job[]>(); // per organization
  private readonly waiting = new Map<string, Array<(j: Job | null) => void>>();
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly jobTimeoutMs = JOB_TIMEOUT_MS,
  ) {}

  // A harness says it's still there (it polls `GET /v1/analysis/harness`
  // while its workers are busy answering).
  touch(organizationId: string): void {
    this.seen.set(organizationId, this.now());
  }

  listening(organizationId: string): boolean {
    const at = this.seen.get(organizationId);
    return at !== undefined && this.now() - at < LISTENING_MS;
  }

  structured<T>(
    model: string,
    system: string,
    prompt: string,
    schema: z.ZodType<T>,
  ): Promise<{ output: T; usage: Usage }> {
    const organizationId = scope.getStore()?.organizationId;
    if (!organizationId || !this.listening(organizationId)) {
      return Promise.reject(new NoModelError(NO_KEY));
    }
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const job: Job = {
        id,
        model,
        system,
        prompt,
        schema: harnessSchema(schema),
        organizationId,
        zod: schema as z.ZodType<unknown>,
        resolve: resolve as Job['resolve'],
        reject,
        timer: setTimeout(() => {
          this.drop(job);
          reject(new LlmError(`the harness didn't answer ${model} in time`));
        }, this.jobTimeoutMs),
      };
      job.timer.unref?.();
      this.jobs.set(id, job);
      const waiter = this.waiting.get(organizationId)?.shift();
      if (waiter) waiter(job);
      else
        this.queue.set(organizationId, [
          ...(this.queue.get(organizationId) ?? []),
          job,
        ]);
    });
  }

  // The next job for this organization, waiting up to waitMs for one.
  async next(
    organizationId: string,
    waitMs: number,
  ): Promise<HarnessJob | null> {
    this.seen.set(organizationId, this.now());
    const queued = this.queue.get(organizationId);
    const ready = queued?.shift();
    if (ready) return view(ready);
    if (waitMs <= 0) return null;
    const job = await new Promise<Job | null>((resolve) => {
      const list = this.waiting.get(organizationId) ?? [];
      const waiter = (j: Job | null) => {
        clearTimeout(timer);
        resolve(j);
      };
      const timer = setTimeout(() => {
        const l = this.waiting.get(organizationId) ?? [];
        this.waiting.set(
          organizationId,
          l.filter((w) => w !== waiter),
        );
        resolve(null);
      }, waitMs);
      timer.unref?.();
      list.push(waiter);
      this.waiting.set(organizationId, list);
    });
    this.seen.set(organizationId, this.now());
    return job ? view(job) : null;
  }

  // The harness's answer. An answer that doesn't match the schema leaves the
  // job open, so the harness can try again with the issues.
  complete(
    organizationId: string,
    id: string,
    answer: HarnessAnswer,
  ): CompleteResult {
    this.seen.set(organizationId, this.now());
    const job = this.jobs.get(id);
    if (!job || job.organizationId !== organizationId) {
      return { status: 'unknown' };
    }
    if (answer.error !== undefined) {
      this.drop(job);
      job.reject(new LlmError(`the harness failed: ${answer.error}`));
      return { status: 'done' };
    }
    const parsed = job.zod.safeParse(answer.output);
    if (!parsed.success) {
      return {
        status: 'invalid',
        issues: z.prettifyError(parsed.error),
      };
    }
    this.drop(job);
    job.resolve({
      output: parsed.data,
      usage: {
        model: job.model,
        inputTokens: answer.usage?.inputTokens ?? 0,
        outputTokens: answer.usage?.outputTokens ?? 0,
      },
    });
    return { status: 'done' };
  }

  private drop(job: Job) {
    clearTimeout(job.timer);
    this.jobs.delete(job.id);
    const q = this.queue.get(job.organizationId);
    if (q)
      this.queue.set(
        job.organizationId,
        q.filter((j) => j !== job),
      );
  }
}

// The answer's JSON Schema as agent CLIs take it: draft-07 (Claude Code's
// --json-schema rejects 2020-12) and without a $schema key.
export function harnessSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, {
    io: 'output',
    target: 'draft-7',
  }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

const view = (j: Job): HarnessJob => ({
  id: j.id,
  model: j.model,
  system: j.system,
  prompt: j.prompt,
  schema: j.schema,
});
