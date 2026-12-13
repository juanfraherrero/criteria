#!/bin/sh
# Records one real session of Claude Code or Codex and checks what thought
# stored. Uses the real agent, so it needs its login and spends a few cents:
# run it by hand or from the "e2e agents" workflow, not on every PR.
#
#   sh e2e/agents/run.sh claude    # ANTHROPIC_API_KEY, or your own `claude` login
#   sh e2e/agents/run.sh codex     # OPENAI_API_KEY, or your own `codex` login
#
# thought's data and the agent's hook config go to a temp dir; your own agent
# settings are not changed.
set -eu

agent=${1:?usage: run.sh claude|codex}
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
fail() { echo "FAIL: $*" >&2; [ -f "$tmp/agent.log" ] && tail -40 "$tmp/agent.log" >&2; exit 1; }

(cd "$root" && go build -o "$tmp/thought" ./cmd/thought)
export THOUGHT_HOME="$tmp/thought-home"
work=$tmp/work
mkdir -p "$work"
printf 'one\n' > "$work/a.txt"; printf 'two\n' > "$work/b.txt"
prompt="Run ls in the current directory with the shell tool, then reply with the number of files. One line."

case $agent in
claude)
  command -v claude >/dev/null || fail "claude is not installed"
  settings=$tmp/claude-settings.json
  "$tmp/thought" install --agent claude --settings "$settings" >/dev/null
  # --settings adds thought's hooks to this run only; the login is yours or ANTHROPIC_API_KEY.
  (cd "$work" && claude -p "$prompt" --settings "$settings" --allowedTools "Bash(ls:*)" \
    --thinking-display summarized < /dev/null) > "$tmp/agent.log" 2>&1 || fail "claude failed"
  want="SessionStart UserPromptSubmit PreToolUse PostToolUse Stop SessionEnd"
  ;;
codex)
  command -v codex >/dev/null || fail "codex is not installed"
  export CODEX_HOME="$tmp/codex-home"
  mkdir -p "$CODEX_HOME"
  if [ -n "${OPENAI_API_KEY:-}" ]; then
    printenv OPENAI_API_KEY | codex login --with-api-key > /dev/null
  elif [ -f "$HOME/.codex/auth.json" ]; then
    cp "$HOME/.codex/auth.json" "$CODEX_HOME/"
  else
    fail "no Codex login: set OPENAI_API_KEY or run codex login"
  fi
  "$tmp/thought" install --agent codex >/dev/null
  # Codex runs hooks only once trusted in /hooks; this flag trusts them for this run.
  (cd "$work" && codex exec --dangerously-bypass-hook-trust --skip-git-repo-check --sandbox read-only "$prompt" \
    < /dev/null) > "$tmp/agent.log" 2>&1 || fail "codex failed"
  want="SessionStart UserPromptSubmit PreToolUse PostToolUse Stop"
  ;;
*) fail "unknown agent $agent" ;;
esac

spool=$THOUGHT_HOME/events.jsonl
[ -f "$spool" ] || fail "no records: thought's hooks didn't run"
[ ! -s "$THOUGHT_HOME/errors.log" ] || fail "errors: $(cat "$THOUGHT_HOME/errors.log")"
python3 - "$spool" "$agent" $want <<'PY' || fail "missing records"
import json, sys
spool, agent, want = sys.argv[1], sys.argv[2], sys.argv[3:]
recs = [json.loads(l) for l in open(spool)]
events = [r["event"] for r in recs if r["kind"] == "hook"]
lines = [r for r in recs if r["kind"] == "transcript"]
print(f"{agent}: {len(events)} hook events {sorted(set(events))}, {len(lines)} transcript lines")
missing = [e for e in want if e not in events]
assert not missing, f"missing hook events: {missing}"
assert lines, "no transcript lines"
assert all(r["agent"] == agent and r["session_id"] for r in recs), "records without agent/session"
PY
echo "PASS $agent records a real session"
