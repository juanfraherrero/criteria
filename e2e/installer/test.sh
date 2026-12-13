#!/bin/sh
# End-to-end test of install.sh, as a new developer would run it:
# `curl … | sh` against a release, on a machine with Claude Code and Codex.
# The release is served from DIST_DIR by a local HTTP server and everything is
# installed into a throwaway HOME, so nothing on this machine changes.
#
#   sh e2e/installer/test.sh DIST_DIR
#
# DIST_DIR is goreleaser's dist/ (CI) or e2e/installer/package.sh's output.
# Needs sh, curl, tar, python3 (for the server and JSON checks).
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd)
dist=$(cd "${1:?usage: test.sh DIST_DIR}" && pwd)
# Physical path: thought writes its resolved location into the hooks
# (macOS: /var is a symlink to /private/var).
tmp=$(cd "$(mktemp -d)" && pwd -P)
srv=
cleanup() { if [ -n "$srv" ]; then kill "$srv" 2>/dev/null; wait "$srv" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }

# A web root with a good release and one whose checksums don't match.
mkdir -p "$tmp/www/good" "$tmp/www/bad"
cp "$dist"/checksums.txt "$dist"/thought_* "$tmp/www/good/"
cp "$dist"/thought_* "$tmp/www/bad/"
sed 's/^[0-9a-f]\{8\}/00000000/' "$dist/checksums.txt" > "$tmp/www/bad/checksums.txt"

port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$tmp/www" >/dev/null 2>&1 &
srv=$!
i=0
until curl -fs "http://127.0.0.1:$port/good/checksums.txt" >/dev/null; do
  i=$((i + 1)); [ $i -lt 100 ] || fail "local release server didn't start"; sleep 0.1
done

# Runs a command as on a fresh machine: only HOME and a system PATH.
fresh() { # fresh HOME CMD...
  h=$1; shift
  env -i HOME="$h" PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin "$@"
}
install_from() { # install_from good|bad HOME BINDIR [VAR=value...]
  where=$1 h=$2 bin=$3; shift 3
  fresh "$h" THOUGHT_BASE_URL="http://127.0.0.1:$port/$where" THOUGHT_INSTALL_DIR="$bin" "$@" sh < "$root/install.sh"
}
json() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print($2)" "$1"; }

# --- 1. a checksum mismatch installs nothing --------------------------------
h=$tmp/bad-home; mkdir -p "$h/.claude"
if install_from bad "$h" "$tmp/bad-bin" >"$tmp/out" 2>&1; then fail "install.sh accepted a bad checksum"; fi
grep -q "checksum mismatch" "$tmp/out" || fail "no checksum message: $(cat "$tmp/out")"
[ ! -e "$tmp/bad-bin/thought" ] || fail "binary installed despite the bad checksum"
[ ! -e "$h/.claude/settings.json" ] || fail "hooks installed despite the bad checksum"
ok "checksum mismatch: refused, nothing installed"

# --- 2. a machine with Claude Code and Codex, each with its own hooks ------
h=$tmp/home; bin=$tmp/bin
mkdir -p "$h/.claude" "$h/.codex"
cp "$root/e2e/testdata/install/claude-settings.json" "$h/.claude/settings.json"
cp "$root/e2e/testdata/install/codex-hooks.json" "$h/.codex/hooks.json"
install_from good "$h" "$bin" >"$tmp/out" 2>&1 || fail "install.sh: $(cat "$tmp/out")"
[ -x "$bin/thought" ] || fail "no binary in $bin"
fresh "$h" "$bin/thought" version | grep -q '^thought ' || fail "thought version"
grep -q "/hooks" "$tmp/out" || fail "install didn't tell Codex users to trust the hooks"
ok "installed $(fresh "$h" "$bin/thought" version)"

s=$h/.claude/settings.json c=$h/.codex/hooks.json
[ "$(json "$s" "sum(1 for e in d['hooks'].values() for g in e for x in g['hooks'] if x['command'].endswith(' hook claude'))")" = 15 ] ||
  fail "Claude settings should have 15 thought hooks"
[ "$(json "$c" "sum(1 for e in d['hooks'].values() for g in e for x in g['hooks'] if x['command'].endswith(' hook codex'))")" = 13 ] ||
  fail "Codex hooks.json should have 13 thought hooks"
json "$s" "d['hooks']['PostToolUse'][0]['hooks'][0]['command']" | grep -q prettier || fail "user's Claude hook lost"
json "$s" "d['model']" | grep -q opus || fail "user's Claude settings lost"
json "$c" "d['hooks']['PreToolUse'][0]['hooks'][0]['command']" | grep -q policy.py || fail "user's Codex hook lost"
cmd=$(json "$s" "d['hooks']['Stop'][-1]['hooks'][0]['command']")
case "$cmd" in "\"$bin/thought\" hook claude") ;; *) fail "hook command is $cmd" ;; esac
ok "hooks: 15 for Claude Code, 13 for Codex, the user's own hooks kept"

# --- 3. the installed hooks record ------------------------------------------
tr=$tmp/transcript.jsonl
printf '%s\n' '{"type":"user","message":{"role":"user","content":"hola"}}' > "$tr"
for agent in claude codex; do
  out=$(printf '{"session_id":"s-%s","hook_event_name":"Stop","transcript_path":"%s","cwd":"/w"}' "$agent" "$tr" |
    fresh "$h" sh -c "$(json "$( [ $agent = claude ] && echo "$s" || echo "$c")" "d['hooks']['Stop'][-1]['hooks'][0]['command']")" 2>&1) ||
    fail "$agent hook failed"
  [ -z "$out" ] || fail "$agent hook printed: $out"
done
spool=$h/.thought/events.jsonl
[ -f "$spool" ] || fail "no spool at $spool"
n_hook=$(python3 -c "import json,sys; print(sum(1 for l in open(sys.argv[1]) if json.loads(l)['kind']=='hook'))" "$spool")
n_line=$(python3 -c "import json,sys; print(sum(1 for l in open(sys.argv[1]) if json.loads(l)['kind']=='transcript'))" "$spool")
[ "$n_hook" = 2 ] || fail "want 2 hook records, got $n_hook"
[ "$n_line" = 1 ] || fail "want the transcript line once, got $n_line"
fresh "$h" "$bin/thought" status | grep -q "(3 records)" || fail "status: $(fresh "$h" "$bin/thought" status)"
ok "the hooks' commands, run as the agents run them, record (2 events, 1 transcript line)"

# --- 4. uninstall leaves the user's config as it was -------------------------
fresh "$h" "$bin/thought" uninstall >/dev/null
python3 - "$s" "$root/e2e/testdata/install/claude-settings.json" "$c" "$root/e2e/testdata/install/codex-hooks.json" <<'PY' || fail "uninstall didn't restore the user's config"
import json, sys
for got, want in [(sys.argv[1], sys.argv[2]), (sys.argv[3], sys.argv[4])]:
    assert json.load(open(got)) == json.load(open(want)), got
PY
ok "uninstall: back to the user's original config"

# --- 5. THOUGHT_NO_HOOKS installs only the binary ---------------------------
h=$tmp/nohooks-home; mkdir -p "$h/.claude"
install_from good "$h" "$tmp/nohooks-bin" THOUGHT_NO_HOOKS=1 >/dev/null 2>&1 || fail "install.sh with THOUGHT_NO_HOOKS"
[ -x "$tmp/nohooks-bin/thought" ] || fail "THOUGHT_NO_HOOKS: no binary"
[ ! -e "$h/.claude/settings.json" ] || fail "THOUGHT_NO_HOOKS: settings changed"
ok "THOUGHT_NO_HOOKS=1: binary only"

# --- 6. no agent on the machine: a clear error, binary still installed ------
h=$tmp/noagent-home; mkdir -p "$h"
if install_from good "$h" "$tmp/noagent-bin" >"$tmp/out" 2>&1; then fail "install.sh should fail without agents"; fi
grep -q "no supported agent" "$tmp/out" || fail "no clear message: $(cat "$tmp/out")"
[ -x "$tmp/noagent-bin/thought" ] || fail "binary should stay installed"
ok "no agent found: says so"

echo "PASS install.sh e2e"
