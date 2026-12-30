import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { asOrganization, harnessSchema, LlmBroker, NO_KEY } from './broker.js';
import { attemptAnalysisSchema, synthesisSchema } from './insights.schemas.js';
import { LlmError, NoModelError } from './llm.js';

const schema = z.object({ category: z.enum(['ux', 'tests']), notes: z.string() });

describe('LlmBroker', () => {
  it('has no model outside an organization or without a harness listening', async () => {
    const b = new LlmBroker();
    await expect(b.structured('m', 's', 'p', schema)).rejects.toBeInstanceOf(NoModelError);
    await expect(
      asOrganization('org-a', () => b.structured('m', 's', 'p', schema)),
    ).rejects.toThrow(NO_KEY);
  });

  it('hands a job to its own organization only, with its JSON schema, and returns the checked answer', async () => {
    const b = new LlmBroker();
    await b.next('org-a', 0); // org-a's harness is listening
    const pending = asOrganization('org-a', () =>
      b.structured('claude-haiku-5-5', 'system', 'prompt', schema),
    );
    expect(await b.next('org-b', 0)).toBeNull();
    const job = (await b.next('org-a', 0))!;
    expect(job).toMatchObject({ model: 'claude-haiku-5-5', system: 'system', prompt: 'prompt' });
    expect(job.schema).toMatchObject({
      type: 'object',
      properties: { category: { enum: ['ux', 'tests'] } },
      required: ['category', 'notes'],
    });

    expect(b.complete('org-b', job.id, { output: { category: 'ux', notes: '' } })).toEqual({ status: 'unknown' });
    const bad = b.complete('org-a', job.id, { output: { category: 'docs' } });
    expect(bad.status).toBe('invalid');
    expect(b.complete('org-a', job.id, {
      output: { category: 'ux', notes: 'n' },
      usage: { inputTokens: 10, outputTokens: 5 },
    })).toEqual({ status: 'done' });
    await expect(pending).resolves.toEqual({
      output: { category: 'ux', notes: 'n' },
      usage: { model: 'claude-haiku-5-5', inputTokens: 10, outputTokens: 5 },
    });
    expect(b.complete('org-a', job.id, { output: {} })).toEqual({ status: 'unknown' });
  });

  it('wakes a waiting harness when a job arrives', async () => {
    const b = new LlmBroker();
    const waiting = b.next('org-a', 5_000);
    const pending = asOrganization('org-a', () => b.structured('m', 's', 'p', schema));
    const job = (await waiting)!;
    b.complete('org-a', job.id, { output: { category: 'tests', notes: '' } });
    await expect(pending).resolves.toMatchObject({ output: { category: 'tests' } });
  });

  it('fails the call when the harness reports an error or never answers', async () => {
    const b = new LlmBroker(Date.now, 20);
    await b.next('org-a', 0);
    const failed = asOrganization('org-a', () => b.structured('m', 's', 'p', schema));
    const job = (await b.next('org-a', 0))!;
    b.complete('org-a', job.id, { error: 'claude exited 1' });
    await expect(failed).rejects.toThrow('claude exited 1');
    await expect(failed).rejects.toBeInstanceOf(LlmError);

    const late = asOrganization('org-a', () => b.structured('m', 's', 'p', schema));
    await expect(late).rejects.toThrow("didn't answer");
  });

  it('gives the harness draft-07 schemas without $schema, which Claude Code accepts', () => {
    for (const s of [schema, attemptAnalysisSchema, synthesisSchema]) {
      const json = harnessSchema(s);
      expect(json.$schema).toBeUndefined();
      expect(JSON.stringify(json)).not.toContain('2020-12');
      expect(json.type).toBe('object');
    }
  });

  it('stops counting a harness as listening a minute after its last poll', async () => {
    let now = 1_000_000;
    const b = new LlmBroker(() => now);
    await b.next('org-a', 0);
    expect(b.listening('org-a')).toBe(true);
    now += 61_000;
    expect(b.listening('org-a')).toBe(false);
  });
});
