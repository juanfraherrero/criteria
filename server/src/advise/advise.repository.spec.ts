import { legacyDeliverable } from './advise.repository.js';

describe('legacyDeliverable', () => {
  it('maps repo to a fact and intent to an ask, with the evidence length and no saving', () => {
    expect(
      legacyDeliverable({
        id: 'l1',
        kind: 'repo',
        text: 'Run make check',
        evidence: [{ a: 1 }, { a: 2 }],
      }),
    ).toEqual({
      id: 'l1',
      deliverKind: 'fact',
      text: 'Run make check',
      steps: null,
      evidenceCount: 2,
      savingUsd: null,
    });
    expect(
      legacyDeliverable({ id: 'l2', kind: 'intent', text: 'Which?', evidence: {} }),
    ).toMatchObject({ deliverKind: 'ask', evidenceCount: 0 });
    expect(
      legacyDeliverable({ id: 'l3', kind: 'other', text: 'x', evidence: [] }),
    ).toBeNull();
  });
});
