// Links sessions to pull requests. An attempt is every session seen on one
// branch of one repo; its pull request (if any) decides how it ended. Pure:
// the inputs come from the database and GitHub, the output goes back to them.

export type Outcome = 'merged' | 'closed' | 'abandoned' | 'in_progress';

export interface SessionOnBranch {
  sessionId: string;
  branch: string;
  firstSeen: Date;
  lastActivity: Date; // the session's latest event
}

export interface FeatureRef {
  id: string;
  prNumber: number;
  headBranch: string;
  state: 'open' | 'merged' | 'closed';
}

export interface AttemptPlan {
  branch: string;
  featureId: string | null;
  outcome: Outcome;
  sessionIds: string[];
  firstActivity: Date;
  lastActivity: Date;
}

export interface LinkOptions {
  defaultBranch: string;
  now: Date;
  abandonAfterMs: number; // no pull request and quiet this long: abandoned
}

// Branches that aren't a try at a feature: the default branch, and a detached HEAD.
const notAnAttempt = (branch: string, defaultBranch: string) =>
  !branch || branch === 'HEAD' || branch === defaultBranch;

export function planAttempts(
  seen: SessionOnBranch[],
  features: FeatureRef[],
  options: LinkOptions,
): AttemptPlan[] {
  // The latest pull request opened from each branch decides.
  const byBranch = new Map<string, FeatureRef>();
  for (const f of features) {
    const known = byBranch.get(f.headBranch);
    if (!known || f.prNumber > known.prNumber) byBranch.set(f.headBranch, f);
  }

  const attempts = new Map<string, AttemptPlan>();
  for (const s of seen) {
    if (notAnAttempt(s.branch, options.defaultBranch)) continue;
    let a = attempts.get(s.branch);
    if (!a) {
      a = {
        branch: s.branch,
        featureId: null,
        outcome: 'in_progress',
        sessionIds: [],
        firstActivity: s.firstSeen,
        lastActivity: s.lastActivity,
      };
      attempts.set(s.branch, a);
    }
    if (!a.sessionIds.includes(s.sessionId)) a.sessionIds.push(s.sessionId);
    if (s.firstSeen < a.firstActivity) a.firstActivity = s.firstSeen;
    if (s.lastActivity > a.lastActivity) a.lastActivity = s.lastActivity;
  }

  for (const a of attempts.values()) {
    const pr = byBranch.get(a.branch);
    if (pr) {
      a.featureId = pr.id;
      a.outcome = pr.state === 'open' ? 'in_progress' : pr.state;
    } else {
      const quiet = options.now.getTime() - a.lastActivity.getTime();
      a.outcome = quiet >= options.abandonAfterMs ? 'abandoned' : 'in_progress';
    }
    a.sessionIds.sort();
  }
  return [...attempts.values()].sort((x, y) =>
    x.branch.localeCompare(y.branch),
  );
}
