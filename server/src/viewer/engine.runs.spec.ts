import { ConflictException } from '@nestjs/common';
import { EngineRuns, SingleFlight } from './engine.runs.js';

const gate = () => {
  let release!: (v: string) => void;
  const promise = new Promise<string>((r) => (release = r));
  return { promise, release };
};

describe('SingleFlight', () => {
  const at = () => new Date('2026-12-13T10:00:00Z');

  it('refuses a second run of the same action and repo while one runs, with the running state', async () => {
    const flights = new SingleFlight(at);
    const g = gate();
    const first = flights.run('pipeline', 'a/b', () => g.promise);
    expect(flights.state('pipeline', 'a/b')).toEqual({
      action: 'pipeline',
      repo: 'a/b',
      startedAt: '2026-12-13T10:00:00.000Z',
    });
    const job = vi.fn(async () => 'x');
    const second = flights.run('pipeline', 'a/b', job);
    await expect(second).rejects.toBeInstanceOf(ConflictException);
    await expect(second).rejects.toMatchObject({
      response: {
        statusCode: 409,
        running: { action: 'pipeline', repo: 'a/b' },
      },
    });
    expect(job).not.toHaveBeenCalled();
    g.release('done');
    await expect(first).resolves.toBe('done');
  });

  it('lets another repo or another action run meanwhile, and the same one again after it ends', async () => {
    const flights = new SingleFlight(at);
    const g = gate();
    const first = flights.run('sync', 'a/b', () => g.promise);
    await expect(flights.run('sync', 'c/d', async () => 1)).resolves.toBe(1);
    await expect(flights.run('insights', 'a/b', async () => 2)).resolves.toBe(
      2,
    );
    g.release('ok');
    await first;
    expect(flights.state('sync', 'a/b')).toBeUndefined();
    await expect(flights.run('sync', 'a/b', async () => 3)).resolves.toBe(3);
  });

  it('frees the slot when the job fails', async () => {
    const flights = new SingleFlight(at);
    await expect(
      flights.run('sync', 'a/b', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(flights.run('sync', 'a/b', async () => 'again')).resolves.toBe(
      'again',
    );
  });
});

describe('EngineRuns', () => {
  it('calls the existing services with the repo and the pipeline thresholds, one run at a time', async () => {
    const analysis = { sync: vi.fn(async () => ({ ok: 'sync' })) };
    const insights = { run: vi.fn(async () => ({ ok: 'insights' })) };
    const g = gate();
    const pipeline = { run: vi.fn(() => g.promise) };
    const runs = new EngineRuns(
      analysis as never,
      insights as never,
      pipeline as never,
    );
    await expect(runs.sync('a/b')).resolves.toEqual({ ok: 'sync' });
    expect(analysis.sync).toHaveBeenCalledWith({
      repo: 'a/b',
      abandonAfterHours: 24,
    });
    await runs.runInsights('a/b');
    expect(insights.run).toHaveBeenCalledWith({ repo: 'a/b', force: false });

    const first = runs.runPipeline({
      repo: 'a/b',
      minSplit: 3,
      minLeaf: 2,
      minCount: 3,
    });
    await expect(runs.runPipeline({ repo: 'a/b' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(pipeline.run).toHaveBeenCalledTimes(1);
    expect(pipeline.run).toHaveBeenCalledWith({
      repo: 'a/b',
      minSplit: 3,
      minLeaf: 2,
      minCount: 3,
    });
    g.release('r');
    await first;
  });
});
