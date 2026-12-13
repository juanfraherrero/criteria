// Package e2e tests the thought binary the way agents and users run it: it is
// built once, then every test runs it as a separate process in a throwaway
// HOME (with its own ~/.claude, ~/.codex and ~/.thought), and checks the files
// it writes. Nothing outside the test's temp directories is read or changed,
// so it runs the same on a laptop and in CI.
//
//	go test ./e2e/...            run
//	go test ./e2e/... -update    rewrite the golden files after an intended change
package e2e

import (
	"bufio"
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
)

var update = flag.Bool("update", false, "rewrite golden files")

var bin string // the thought binary under test

func TestMain(m *testing.M) {
	flag.Parse()
	dir, err := os.MkdirTemp("", "thought-e2e-bin-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	bin = filepath.Join(dir, "thought")
	if runtime.GOOS == "windows" {
		bin += ".exe"
	}
	build := exec.Command("go", "build", "-o", bin, "../cmd/thought")
	build.Stdout, build.Stderr = os.Stdout, os.Stderr
	if err := build.Run(); err != nil {
		fmt.Fprintln(os.Stderr, "building thought:", err)
		os.Exit(1)
	}
	// thought writes the resolved path (macOS: /var is a symlink to /private/var).
	if r, err := filepath.EvalSymlinks(bin); err == nil {
		bin = r
	}
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

// env is one isolated machine: a HOME with nothing but what the test puts in it.
type env struct {
	t    *testing.T
	home string
}

func newEnv(t *testing.T, agents ...string) *env {
	t.Helper()
	e := &env{t: t, home: t.TempDir()}
	for _, a := range agents {
		os.MkdirAll(e.agentDir(a), 0o755)
	}
	return e
}

func (e *env) agentDir(agent string) string { return filepath.Join(e.home, "."+agent) }
func (e *env) claudeSettings() string       { return filepath.Join(e.home, ".claude", "settings.json") }
func (e *env) codexHooks() string           { return filepath.Join(e.home, ".codex", "hooks.json") }
func (e *env) thoughtHome() string          { return filepath.Join(e.home, ".thought") }
func (e *env) spool() string                { return filepath.Join(e.thoughtHome(), "events.jsonl") }

// environ is the process environment with HOME pointing at the test's, the
// agents' own config variables removed, and an empty PATH so real `claude` or
// `codex` commands on the machine don't count as installed agents.
func (e *env) environ() []string {
	drop := map[string]bool{"HOME": true, "USERPROFILE": true, "CLAUDE_CONFIG_DIR": true, "CODEX_HOME": true, "THOUGHT_HOME": true, "PATH": true}
	var out []string
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		if !drop[strings.ToUpper(k)] {
			out = append(out, kv)
		}
	}
	return append(out, "HOME="+e.home, "USERPROFILE="+e.home, "PATH="+filepath.Join(e.home, "no-bin"))
}

type result struct {
	stdout, stderr string
	code           int
}

func (e *env) run(stdin string, args ...string) result {
	e.t.Helper()
	cmd := exec.Command(bin, args...)
	cmd.Env = e.environ()
	cmd.Dir = e.home
	cmd.Stdin = strings.NewReader(stdin)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	err := cmd.Run()
	code := 0
	if ee, ok := err.(*exec.ExitError); ok {
		code = ee.ExitCode()
	} else if err != nil {
		e.t.Fatalf("running thought %v: %v", args, err)
	}
	return result{out.String(), errb.String(), code}
}

func (e *env) mustRun(args ...string) string {
	e.t.Helper()
	r := e.run("", args...)
	if r.code != 0 {
		e.t.Fatalf("thought %v: exit %d\nstdout: %s\nstderr: %s", args, r.code, r.stdout, r.stderr)
	}
	return r.stdout
}

// hooksIn returns event -> thought commands in a hooks file.
func hooksIn(t *testing.T, path string) map[string][]string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var f struct {
		Hooks map[string][]struct {
			Hooks []struct {
				Command string `json:"command"`
			} `json:"hooks"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatalf("%s: %v", path, err)
	}
	out := map[string][]string{}
	for ev, groups := range f.Hooks {
		for _, g := range groups {
			for _, h := range g.Hooks {
				if strings.Contains(h.Command, "thought") {
					out[ev] = append(out[ev], h.Command)
				}
			}
		}
	}
	return out
}

var claudeEvents = []string{"SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
	"PermissionRequest", "PermissionDenied", "Notification", "Stop", "StopFailure", "SubagentStart", "SubagentStop",
	"PreCompact", "PostCompact", "SessionEnd"}
var codexEvents = []string{"SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse",
	"PostModelRequest", "PreCompact", "PostCompact", "SubagentStart", "SubagentStop", "Stop", "Interrupt", "SessionEnd"}

func assertHooks(t *testing.T, path, agent string, want []string) {
	t.Helper()
	got := hooksIn(t, path)
	if len(got) != len(want) {
		t.Errorf("%s: thought hooks for %d events, want %d: %v", path, len(got), len(want), keys(got))
	}
	for _, ev := range want {
		cmds := got[ev]
		if len(cmds) != 1 {
			t.Errorf("%s: %s has %d thought hooks, want 1", path, ev, len(cmds))
			continue
		}
		if !strings.HasSuffix(cmds[0], `" hook `+agent) || !strings.Contains(cmds[0], filepath.ToSlash(bin)) {
			t.Errorf("%s: %s runs %q, want the absolute path of the binary and `hook %s`", path, ev, cmds[0], agent)
		}
	}
}

func keys[V any](m map[string]V) []string {
	var k []string
	for x := range m {
		k = append(k, x)
	}
	sort.Strings(k)
	return k
}

// --- install ----------------------------------------------------------------

func TestInstallDetectsAgents(t *testing.T) {
	cases := []struct {
		name       string
		agents     []string
		wantClaude bool
		wantCodex  bool
	}{
		{"claude only", []string{"claude"}, true, false},
		{"codex only", []string{"codex"}, false, true},
		{"both", []string{"claude", "codex"}, true, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := newEnv(t, c.agents...)
			out := e.mustRun("install")
			if c.wantClaude {
				assertHooks(t, e.claudeSettings(), "claude", claudeEvents)
			} else if _, err := os.Stat(e.claudeSettings()); err == nil {
				t.Error("installed Claude hooks on a machine without Claude Code")
			}
			if c.wantCodex {
				assertHooks(t, e.codexHooks(), "codex", codexEvents)
				if !strings.Contains(out, "/hooks") {
					t.Errorf("install must tell Codex users to trust the hooks in /hooks:\n%s", out)
				}
			} else if _, err := os.Stat(e.codexHooks()); err == nil {
				t.Error("installed Codex hooks on a machine without Codex")
			}
		})
	}
	t.Run("none", func(t *testing.T) {
		e := newEnv(t)
		r := e.run("", "install")
		if r.code == 0 || !strings.Contains(r.stderr, "no supported agent") {
			t.Errorf("want a clear failure without agents, got exit %d: %s", r.code, r.stderr)
		}
	})
	t.Run("explicit agent", func(t *testing.T) {
		e := newEnv(t)
		e.mustRun("install", "--agent", "codex")
		assertHooks(t, e.codexHooks(), "codex", codexEvents)
	})
}

// TestInstallGolden installs over existing user config and compares the
// result, byte for byte, with the golden files; then checks that installing
// again changes nothing and that uninstall gives back the original config.
func TestInstallGolden(t *testing.T) {
	e := newEnv(t, "claude", "codex")
	files := map[string]string{"claude-settings": e.claudeSettings(), "codex-hooks": e.codexHooks()}
	for name, path := range files {
		copyFile(t, filepath.Join("testdata", "install", name+".json"), path)
	}

	e.mustRun("install", "--thinking-summaries")
	first := map[string]string{}
	for name, path := range files {
		got := readNormalized(t, path)
		first[name] = got
		golden := filepath.Join("testdata", "install", name+".golden.json")
		if *update {
			os.WriteFile(golden, []byte(got), 0o644)
			continue
		}
		want, err := os.ReadFile(golden)
		if err != nil {
			t.Fatalf("%v (run with -update to create it)", err)
		}
		if runtime.GOOS == "windows" {
			// Codex hooks also get commandWindows there; compare the rest.
			var g, w any
			json.Unmarshal([]byte(got), &g)
			json.Unmarshal(want, &w)
			if !equalJSON(dropKey(g, "commandWindows"), w) {
				t.Errorf("%s after install differs from %s:\n%s", name, golden, got)
			}
		} else if got != string(want) {
			t.Errorf("%s after install differs from %s:\n%s", name, golden, got)
		}
	}

	e.mustRun("install", "--thinking-summaries")
	for name, path := range files {
		if readNormalized(t, path) != first[name] {
			t.Errorf("%s: installing twice changed the file", name)
		}
	}

	out := e.mustRun("status")
	if !strings.Contains(out, "claude: 15 hooks") || !strings.Contains(out, "codex: 13 hooks") {
		t.Errorf("status:\n%s", out)
	}

	e.mustRun("uninstall")
	for name, path := range files {
		orig := jsonOf(t, filepath.Join("testdata", "install", name+".json"))
		got := jsonOf(t, path)
		delete(got, "showThinkingSummaries") // a setting, kept on purpose
		if !equalJSON(orig, got) {
			t.Errorf("%s after uninstall differs from the original:\n%v\nvs\n%v", name, got, orig)
		}
	}
	if backups, _ := filepath.Glob(e.claudeSettings() + ".thought-backup-*"); len(backups) == 0 {
		t.Error("install must back the settings up")
	}
}

// dropKey removes key from every object in v.
func dropKey(v any, key string) any {
	switch x := v.(type) {
	case map[string]any:
		delete(x, key)
		for k := range x {
			x[k] = dropKey(x[k], key)
		}
	case []any:
		for i := range x {
			x[i] = dropKey(x[i], key)
		}
	}
	return v
}

func copyFile(t *testing.T, from, to string) {
	t.Helper()
	b, err := os.ReadFile(from)
	if err != nil {
		t.Fatal(err)
	}
	os.MkdirAll(filepath.Dir(to), 0o755)
	if err := os.WriteFile(to, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

// readNormalized is the file with the binary's path replaced by <thought>, so
// golden files don't depend on where the test built it.
func readNormalized(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	s := strings.ReplaceAll(string(b), filepath.ToSlash(bin), "<thought>")
	return strings.ReplaceAll(s, strings.ReplaceAll(bin, `\`, `\\`), "<thought>")
}

func jsonOf(t *testing.T, path string) map[string]any {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func equalJSON(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return bytes.Equal(x, y)
}

// --- recording ----------------------------------------------------------------

// A session fixture replays what an agent does: before each step some lines are
// appended to the transcripts, then the step's hook payloads are sent to
// `thought hook <agent>`, all at once (the agent runs async hooks in parallel).
type session struct {
	Agent string `json:"agent"`
	// Transcript paths relative to a temp dir. $TRANSCRIPT, $SUBAGENT_TRANSCRIPT
	// and $CWD in payloads are replaced by their absolute paths.
	Transcript         string `json:"transcript"`
	SubagentTranscript string `json:"subagent_transcript"`
	Steps              []struct {
		Append    []json.RawMessage `json:"append"`
		AppendSub []json.RawMessage `json:"append_subagent"`
		Fire      []json.RawMessage `json:"fire"`
	} `json:"steps"`
}

type record struct {
	Kind      string          `json:"kind"`
	Agent     string          `json:"agent"`
	SessionID string          `json:"session_id"`
	Event     string          `json:"event"`
	AgentID   string          `json:"agent_id"`
	Source    string          `json:"source"`
	Payload   json.RawMessage `json:"payload"`
	Line      json.RawMessage `json:"line"`
}

func readSpool(t *testing.T, path string) []record {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatalf("spool: %v", err)
	}
	defer f.Close()
	var out []record
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 64<<20)
	for n := 1; sc.Scan(); n++ {
		var r record
		if err := json.Unmarshal(sc.Bytes(), &r); err != nil {
			t.Fatalf("spool line %d is not a JSON record: %v", n, err)
		}
		out = append(out, r)
	}
	return out
}

func appendLines(t *testing.T, path string, lines []json.RawMessage) {
	t.Helper()
	if len(lines) == 0 {
		return
	}
	os.MkdirAll(filepath.Dir(path), 0o755)
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	for _, l := range lines {
		var c bytes.Buffer
		json.Compact(&c, l)
		c.WriteByte('\n')
		f.Write(c.Bytes())
	}
}

func TestRecordSessions(t *testing.T) {
	for _, name := range []string{"claude", "codex"} {
		t.Run(name, func(t *testing.T) {
			var s session
			b, err := os.ReadFile(filepath.Join("testdata", "sessions", name+".json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(b, &s); err != nil {
				t.Fatal(err)
			}
			e := newEnv(t, s.Agent)
			e.mustRun("install")

			work := t.TempDir()
			tr := filepath.Join(work, filepath.FromSlash(s.Transcript))
			sub := filepath.Join(work, filepath.FromSlash(s.SubagentTranscript))
			repl := strings.NewReplacer(
				"$TRANSCRIPT", jsonPath(tr), "$SUBAGENT_TRANSCRIPT", jsonPath(sub), "$CWD", jsonPath(work))

			wantHooks := map[string]int{}
			wantLines := map[string]int{} // compact line -> times appended
			for i, st := range s.Steps {
				appendLines(t, tr, st.Append)
				appendLines(t, sub, st.AppendSub)
				for _, l := range append(append([]json.RawMessage{}, st.Append...), st.AppendSub...) {
					var c bytes.Buffer
					json.Compact(&c, l)
					wantLines[c.String()]++
				}
				var wg sync.WaitGroup
				results := make([]result, len(st.Fire))
				for j, p := range st.Fire {
					var ev struct {
						Name string `json:"hook_event_name"`
					}
					json.Unmarshal(p, &ev)
					wantHooks[ev.Name]++
					wg.Add(1)
					go func(j int, payload string) {
						defer wg.Done()
						results[j] = e.run(payload, "hook", s.Agent)
					}(j, repl.Replace(string(p)))
				}
				wg.Wait()
				for j, r := range results {
					if r.code != 0 || r.stdout != "" || r.stderr != "" {
						t.Errorf("step %d hook %d: exit %d, stdout %q, stderr %q; a hook must exit 0 silently", i, j, r.code, r.stdout, r.stderr)
					}
				}
			}

			gotHooks := map[string]int{}
			gotLines := map[string]int{}
			for _, r := range readSpool(t, e.spool()) {
				if r.Agent != s.Agent || r.SessionID == "" {
					t.Errorf("record without agent or session: %+v", r)
				}
				switch r.Kind {
				case "hook":
					gotHooks[r.Event]++
					if len(r.Payload) == 0 {
						t.Errorf("%s record without its payload", r.Event)
					}
				case "transcript":
					gotLines[string(r.Line)]++
					if strings.Contains(r.Source, "sub") && r.AgentID == "" {
						t.Errorf("subagent transcript line without agent_id: %+v", r)
					}
				default:
					t.Errorf("unknown record kind %q", r.Kind)
				}
			}
			if !equalJSON(gotHooks, wantHooks) {
				t.Errorf("hook events stored %v, want %v", gotHooks, wantHooks)
			}
			if !equalJSON(gotLines, wantLines) {
				t.Errorf("every transcript line must be stored exactly once:\n got %v\nwant %v", gotLines, wantLines)
			}
			if b, err := os.ReadFile(filepath.Join(e.thoughtHome(), "errors.log")); err == nil {
				t.Errorf("errors.log:\n%s", b)
			}
		})
	}
}

// jsonPath is path escaped for use inside a JSON string.
func jsonPath(p string) string {
	b, _ := json.Marshal(p)
	return string(b[1 : len(b)-1])
}

// TestConcurrentHooks: many hooks at once while the transcript grows, as in a
// burst of parallel tool calls. Nothing may be lost or stored twice.
func TestConcurrentHooks(t *testing.T) {
	const n = 40
	e := newEnv(t, "claude")
	e.mustRun("install")
	tr := filepath.Join(t.TempDir(), "s.jsonl")
	payload := func(ev string, i int) string {
		b, _ := json.Marshal(map[string]any{"session_id": "s", "hook_event_name": ev, "transcript_path": tr,
			"tool_name": "Bash", "tool_use_id": fmt.Sprintf("t%d", i)})
		return string(b)
	}
	var mu sync.Mutex
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			mu.Lock()
			appendLines(t, tr, []json.RawMessage{json.RawMessage(fmt.Sprintf(`{"n":%d}`, i))})
			mu.Unlock()
			if r := e.run(payload("PostToolUse", i), "hook", "claude"); r.code != 0 || r.stdout != "" {
				t.Errorf("hook %d: %+v", i, r)
			}
		}(i)
	}
	wg.Wait()
	e.run(payload("Stop", n), "hook", "claude") // picks up anything appended after the last read

	hooks, lines := 0, map[string]int{}
	for _, r := range readSpool(t, e.spool()) {
		if r.Kind == "hook" {
			hooks++
		} else {
			lines[string(r.Line)]++
		}
	}
	if hooks != n+1 {
		t.Errorf("%d hook records, want %d", hooks, n+1)
	}
	if len(lines) != n {
		t.Errorf("%d distinct transcript lines, want %d", len(lines), n)
	}
	for l, c := range lines {
		if c != 1 {
			t.Errorf("line %s stored %d times", l, c)
		}
	}
}

func TestHookIgnoresGarbage(t *testing.T) {
	e := newEnv(t, "claude")
	for _, in := range []string{"", "{", "[]", `{"no":"event"}`} {
		for _, agent := range []string{"claude", "codex", "unknown"} {
			if r := e.run(in, "hook", agent); r.code != 0 || r.stdout != "" || r.stderr != "" {
				t.Errorf("hook %s with %q: %+v; want exit 0, no output", agent, in, r)
			}
		}
	}
	if _, err := os.Stat(e.spool()); err == nil {
		t.Error("garbage must not be stored")
	}
	if b, _ := os.ReadFile(filepath.Join(e.thoughtHome(), "errors.log")); len(b) == 0 {
		t.Error("garbage must be explained in errors.log")
	}
}
