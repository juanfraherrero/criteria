// Links sessions to pull requests. An attempt is every session seen on one
// branch of one repo; its pull request (if any) decides how it ended. Pure:
// the inputs come from the database and GitHub, the output goes back to them.
//
// A subagent can stand on a branch its session's main thread never visits
// (an orchestrator on main hands each issue to a subagent in its own
// worktree). Then only that subagent's events belong to the branch's
// attempt: a part with its subagentId. When the main thread is on the branch
// too, the whole session is the part (subagentId null).

export type Outcome = 'merged' | 'closed' | 'abandoned' | 'in_progress';

export interface SessionOnBranch {
  sessionId: string;
  subagentId?: string | null; // seen by this subagent's hooks; null = main thread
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

// What of a session belongs to an attempt: all of it (subagentId null) or
// one subagent's events.
export interface AttemptPart {
  sessionId: string;
  subagentId: string | null;
}

export interface AttemptPlan {
  branch: string;
  featureId: string | null;
  outcome: Outcome;
  sessionIds: string[]; // distinct sessions of the parts
  parts: AttemptPart[];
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
  for (const s of lastBranchOfEachSubagent(seen)) {
    if (notAnAttempt(s.branch, options.defaultBranch)) continue;
    let a = attempts.get(s.branch);
    if (!a) {
      a = {
        branch: s.branch,
        featureId: null,
        outcome: 'in_progress',
        sessionIds: [],
        parts: [],
        firstActivity: s.firstSeen,
        lastActivity: s.lastActivity,
      };
      attempts.set(s.branch, a);
    }
    if (!a.sessionIds.includes(s.sessionId)) a.sessionIds.push(s.sessionId);
    const subagentId = s.subagentId ?? null;
    if (
      !a.parts.some(
        (p) => p.sessionId === s.sessionId && p.subagentId === subagentId,
      )
    )
      a.parts.push({ sessionId: s.sessionId, subagentId });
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
    a.parts = wholeSessionsWin(a.parts);
  }
  return [...attempts.values()].sort((x, y) =>
    x.branch.localeCompare(y.branch),
  );
}

// A session whose main thread is on the branch belongs whole; its subagents'
// slices are already in it. Sorted for stable writes.
export function wholeSessionsWin(parts: AttemptPart[]): AttemptPart[] {
  const whole = new Set(
    parts.filter((p) => p.subagentId === null).map((p) => p.sessionId),
  );
  return parts
    .filter((p) => p.subagentId === null || !whole.has(p.sessionId))
    .sort(
      (x, y) =>
        x.sessionId.localeCompare(y.sessionId) ||
        (x.subagentId ?? '').localeCompare(y.subagentId ?? ''),
    );
}

// A subagent starts on its worktree's own branch (Claude Code names it
// worktree-agent-<id>) and usually switches to the feature branch it pushes.
// Only the branch it was last seen on (SubagentStop) is its work's; the
// branches it left aren't attempts. Main-thread refs are kept as they are.
export function lastBranchOfEachSubagent(
  seen: SessionOnBranch[],
): SessionOnBranch[] {
  const last = new Map<string, SessionOnBranch>();
  for (const s of seen) {
    if (!s.subagentId) continue;
    const key = `${s.sessionId}\0${s.subagentId}`;
    const known = last.get(key);
    if (!known || s.firstSeen > known.firstSeen) last.set(key, s);
  }
  return seen.filter(
    (s) => !s.subagentId || last.get(`${s.sessionId}\0${s.subagentId}`) === s,
  );
}
