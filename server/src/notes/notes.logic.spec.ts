import {
  REPO_TTL_MS,
  SWARM_TTL_MS,
  afterVote,
  expiryOf,
  normalizeForDedupe,
  rankNotes,
} from './notes.logic.js';

const t0 = new Date('2026-12-30T12:00:00Z');

describe('expiryOf', () => {
  it('gives swarm notes a day and repo notes two weeks', () => {
    expect(expiryOf('swarm', t0).getTime()).toBe(t0.getTime() + SWARM_TTL_MS);
    expect(expiryOf('repo', t0).getTime()).toBe(t0.getTime() + REPO_TTL_MS);
    expect(SWARM_TTL_MS).toBe(24 * 3600 * 1000);
    expect(REPO_TTL_MS).toBe(14 * 24 * 3600 * 1000);
  });
});

describe('afterVote', () => {
  const note = {
    scope: 'swarm' as const,
    confirmations: 0,
    refutations: 0,
    status: 'active' as const,
    expiresAt: expiryOf('swarm', t0),
  };

  it('extends a note on confirmation, never shortens it', () => {
    const later = new Date(t0.getTime() + 10 * 3600 * 1000);
    const c = afterVote(note, 'confirm', later);
    expect(c.confirmations).toBe(1);
    expect(c.expiresAt.getTime()).toBe(later.getTime() + SWARM_TTL_MS);
    const early = afterVote(
      { ...note, expiresAt: new Date(t0.getTime() + 99 * 3600 * 1000) },
      'confirm',
      t0,
    );
    expect(early.expiresAt.getTime()).toBe(t0.getTime() + 99 * 3600 * 1000);
  });

  it('refutes at two refutations or more refutations than confirmations', () => {
    const once = afterVote(note, 'refute', t0);
    expect(once.status).toBe('refuted'); // 1 > 0 confirmations
    const defended = afterVote({ ...note, confirmations: 2 }, 'refute', t0);
    expect(defended.status).toBe('active');
    const twice = afterVote(
      { ...note, confirmations: 3, refutations: 1 },
      'refute',
      t0,
    );
    expect(twice.status).toBe('refuted');
  });
});

describe('normalizeForDedupe', () => {
  it('ignores case, punctuation and spacing, not words', () => {
    expect(normalizeForDedupe('  Make test needs DOCKER_HOST! ')).toBe(
      normalizeForDedupe('make test needs docker_host'),
    );
    expect(normalizeForDedupe('make test needs docker')).not.toBe(
      normalizeForDedupe('make build needs docker'),
    );
  });
});

describe('rankNotes', () => {
  const notes = [
    { id: 'a', text: 'billing webhooks need an idempotency key', files: [] },
    {
      id: 'b',
      text: 'orders CSV export tests need TZ=UTC',
      files: ['internal/orders/export.go'],
    },
    { id: 'c', text: 'the orders page paginates by cursor', files: [] },
  ];

  it('orders by shared words and files, dropping what shares nothing', () => {
    const ranked = rankNotes(notes, 'orders export timezone', []);
    expect(ranked.map((r) => r.id)).toEqual(['b', 'c']);
    const byFile = rankNotes(notes, 'flaky', ['internal/orders/export.go']);
    expect(byFile.map((r) => r.id)).toEqual(['b']);
  });

  it('uses similarity when vectors are given, words breaking ties', () => {
    const ranked = rankNotes(notes, 'payments retry', [], {
      query: [1, 0],
      notes: new Map([
        ['a', [0.9, 0.1]],
        ['b', [0, 1]],
        ['c', [0.2, 0.8]],
      ]),
    });
    expect(ranked[0].id).toBe('a');
  });
});
