import { type FeatureRef, planAttempts, type SessionOnBranch } from './link.js';

const at = (h: number) => new Date(Date.UTC(2026, 11, 13, h));
const seen = (
  sessionId: string,
  branch: string,
  first: number,
  last: number,
): SessionOnBranch => ({
  sessionId,
  branch,
  firstSeen: at(first),
  lastActivity: at(last),
});
const pr = (
  id: string,
  prNumber: number,
  headBranch: string,
  state: FeatureRef['state'],
): FeatureRef => ({ id, prNumber, headBranch, state });
const options = {
  defaultBranch: 'main',
  now: at(30),
  abandonAfterMs: 24 * 3_600_000,
};

describe('planAttempts', () => {
  it('groups sessions by branch and takes the outcome from its pull request', () => {
    const plans = planAttempts(
      [
        seen('s1', 'feat/a', 1, 2),
        seen('s2', 'feat/a', 3, 5), // a second session on the same branch
        seen('s3', 'feat/b', 1, 1),
        seen('s4', 'feat/c', 1, 29),
      ],
      [
        pr('fa', 1, 'feat/a', 'merged'),
        pr('fb', 2, 'feat/b', 'closed'),
        pr('fc', 3, 'feat/c', 'open'),
      ],
      options,
    );
    expect(
      plans.map((p) => [p.branch, p.featureId, p.outcome, p.sessionIds]),
    ).toEqual([
      ['feat/a', 'fa', 'merged', ['s1', 's2']],
      ['feat/b', 'fb', 'closed', ['s3']],
      ['feat/c', 'fc', 'in_progress', ['s4']],
    ]);
    expect(plans[0].firstActivity).toEqual(at(1));
    expect(plans[0].lastActivity).toEqual(at(5));
  });

  it('calls a branch without a pull request abandoned once it has been quiet long enough', () => {
    const plans = planAttempts(
      [seen('s1', 'old', 1, 5), seen('s2', 'fresh', 1, 20)],
      [],
      options,
    );
    expect(plans.map((p) => [p.branch, p.outcome, p.featureId])).toEqual([
      ['fresh', 'in_progress', null],
      ['old', 'abandoned', null],
    ]);
  });

  it('skips the default branch and a detached HEAD', () => {
    expect(
      planAttempts(
        [seen('s1', 'main', 1, 1), seen('s2', 'HEAD', 1, 1)],
        [],
        options,
      ),
    ).toEqual([]);
  });

  it('lets the latest pull request from a branch decide', () => {
    const [plan] = planAttempts(
      [seen('s1', 'feat/a', 1, 1)],
      [pr('old', 1, 'feat/a', 'closed'), pr('new', 7, 'feat/a', 'merged')],
      options,
    );
    expect(plan).toMatchObject({ featureId: 'new', outcome: 'merged' });
  });

  it('puts a session that switched branches in each attempt', () => {
    const plans = planAttempts(
      [seen('s1', 'feat/a', 1, 9), seen('s1', 'feat/b', 4, 9)],
      [],
      options,
    );
    expect(plans.map((p) => [p.branch, p.sessionIds])).toEqual([
      ['feat/a', ['s1']],
      ['feat/b', ['s1']],
    ]);
  });
});
