package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/juanfraherrero/criteria/internal/agent/claude"
	"github.com/juanfraherrero/criteria/internal/notes"
)

// notesHome is a Criteria home with no server, a session s1 in acme/shop
// working on the CSV export, and the tools pointed at it.
func notesHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_SERVER", "")
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_NOTES", "")
	t.Setenv("CRITERIA_SWARM", "")
	t.Setenv("CRITERIA_SESSION_ID", "")
	if _, err := notes.TouchSession(home, notes.Hook{Event: "UserPromptSubmit", SessionID: "s1", Agent: "claude",
		Cwd: "/w/one", Repo: "acme/shop", Branch: "feat/export", Prompt: "add CSV export to the orders page"}, time.Now()); err != nil {
		t.Fatal(err)
	}
	return home
}

// mcpCall runs the MCP server over one batch of JSON-RPC lines and returns
// its answers by id.
func mcpCall(t *testing.T, home, cwd string, lines ...string) map[float64]map[string]any {
	t.Helper()
	var out bytes.Buffer
	if err := serveMCP(strings.NewReader(strings.Join(lines, "\n")+"\n"), &out, home, cwd); err != nil {
		t.Fatal(err)
	}
	got := map[float64]map[string]any{}
	sc := bufio.NewScanner(&out)
	for sc.Scan() {
		var m map[string]any
		if err := json.Unmarshal(sc.Bytes(), &m); err != nil {
			t.Fatalf("MCP wrote a line that isn't JSON: %q", sc.Text())
		}
		if m["jsonrpc"] != "2.0" {
			t.Fatalf("not JSON-RPC 2.0: %v", m)
		}
		id, ok := m["id"].(float64)
		if !ok {
			t.Fatalf("answer without an id (notifications get none): %v", m)
		}
		got[id] = m
	}
	return got
}

func toolText(t *testing.T, m map[string]any) (string, bool) {
	t.Helper()
	res, ok := m["result"].(map[string]any)
	if !ok {
		t.Fatalf("no result: %v", m)
	}
	content := res["content"].([]any)
	isErr, _ := res["isError"].(bool)
	return content[0].(map[string]any)["text"].(string), isErr
}

func TestMCPServerListsAndCallsTheNoteTools(t *testing.T) {
	home := notesHome(t)
	got := mcpCall(t, home, "/w/one/internal",
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"criteria_note_write","arguments":{"text":"orders export tests need TZ=UTC","kind":"pitfall","files":["internal/orders/export.go"]}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"criteria_note_search","arguments":{"query":"orders export timezone"}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"criteria_note_write","arguments":{"text":"","kind":"pitfall"}}}`,
		`{"jsonrpc":"2.0","id":6,"method":"nope"}`,
		`{"jsonrpc":"2.0","id":7,"method":"ping"}`,
	)
	init := got[1]["result"].(map[string]any)
	if init["protocolVersion"] != "2025-06-18" || init["serverInfo"].(map[string]any)["name"] != "criteria" {
		t.Fatalf("initialize: %v", init)
	}
	if _, ok := init["capabilities"].(map[string]any)["tools"]; !ok {
		t.Fatalf("initialize must announce tools: %v", init)
	}
	var names []string
	for _, tool := range got[2]["result"].(map[string]any)["tools"].([]any) {
		m := tool.(map[string]any)
		names = append(names, m["name"].(string))
		if m["inputSchema"].(map[string]any)["type"] != "object" {
			t.Errorf("%s: inputSchema must be an object schema", m["name"])
		}
	}
	if !reflect.DeepEqual(names, []string{"criteria_note_write", "criteria_note_search", "criteria_note_vote"}) {
		t.Fatalf("tools %v", names)
	}
	if text, isErr := toolText(t, got[3]); isErr || !strings.Contains(text, "saved") {
		t.Fatalf("write: %q (error %v)", text, isErr)
	}
	ns, _ := notes.Open(home).Notes("acme/shop")
	if len(ns) != 1 || ns[0].SessionID != "s1" || ns[0].Branch != "feat/export" || ns[0].Scope != "swarm" {
		t.Fatalf("the note in the local index: %+v", ns)
	}
	if text, _ := toolText(t, got[4]); !strings.Contains(text, "TZ=UTC") || !strings.Contains(text, ns[0].ClientID) {
		t.Fatalf("search: %q", text)
	}
	if _, isErr := toolText(t, got[5]); !isErr {
		t.Fatal("an empty note must be a tool error")
	}
	if e, ok := got[6]["error"].(map[string]any); !ok || e["code"].(float64) != -32601 {
		t.Fatalf("unknown method: %v", got[6])
	}
	if _, ok := got[7]["result"]; !ok {
		t.Fatalf("ping: %v", got[7])
	}

	vote := mcpCall(t, home, "/w/one", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"criteria_note_vote","arguments":{"id":"`+ns[0].ClientID+`","vote":"refute","reason":"fixed in main"}}}`)
	if text, isErr := toolText(t, vote[1]); isErr || !strings.Contains(text, "refute") {
		t.Fatalf("vote: %q", text)
	}
	if ns, _ = notes.Open(home).Notes("acme/shop"); ns[0].Refutations != 1 {
		t.Fatalf("vote not applied locally: %+v", ns[0])
	}
}

func TestMCPToolsWithoutASessionSayHowToFixIt(t *testing.T) {
	home := notesHome(t)
	got := mcpCall(t, home, "/somewhere/else", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"criteria_note_write","arguments":{"text":"x","kind":"fact"}}}`)
	if text, isErr := toolText(t, got[1]); !isErr || !strings.Contains(text, "CRITERIA_SESSION_ID") {
		t.Fatalf("no session: %q", text)
	}
}

func TestNoteCommandWritesSearchesVotesAndLists(t *testing.T) {
	home := notesHome(t)
	t.Setenv("CRITERIA_SESSION_ID", "s1")
	var out bytes.Buffer
	if err := runNote([]string{"write", "--kind", "fix", "--files", "Makefile", "--scope", "repo", "run make deps before make test"}, &out); err != nil {
		t.Fatal(err)
	}
	ns, _ := notes.Open(home).Notes("acme/shop")
	if len(ns) != 1 || ns[0].Kind != "fix" || ns[0].Scope != "repo" || ns[0].Files[0] != "Makefile" {
		t.Fatalf("written %+v", ns)
	}
	out.Reset()
	runNote([]string{"search", "make", "test"}, &out)
	if !strings.Contains(out.String(), "make deps") {
		t.Fatalf("search printed %q", out.String())
	}
	out.Reset()
	if err := runNote([]string{"vote", ns[0].ClientID, "confirm"}, &out); err != nil {
		t.Fatal(err)
	}
	out.Reset()
	runNote([]string{"list"}, &out)
	if !strings.Contains(out.String(), "make deps") || !strings.Contains(out.String(), "+1") {
		t.Fatalf("list printed %q", out.String())
	}
	if err := runNote([]string{"write", "--kind", "gossip", "x"}, &out); err == nil {
		t.Fatal("an unknown kind must be refused")
	}
	if err := runNote([]string{"vote", ns[0].ClientID, "maybe"}, &out); err == nil {
		t.Fatal("an unknown vote must be refused")
	}
}

// gitRepo makes a repository whose origin is acme/shop, with one commit.
func gitRepo(t *testing.T) string {
	t.Helper()
	repo := t.TempDir()
	for _, args := range [][]string{
		{"init", "-q", "-b", "feat/export"},
		{"remote", "add", "origin", "https://github.com/acme/shop.git"},
		{"-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "--allow-empty", "-m", "a"},
	} {
		cmd := exec.Command("git", append([]string{"-C", repo}, args...)...)
		cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_SYSTEM="+os.DevNull)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	return repo
}

func hookOut(t *testing.T, agentName string, payload map[string]any) map[string]any {
	t.Helper()
	b, _ := json.Marshal(payload)
	out := captureStdout(t, func() { runHook([]string{agentName}, strings.NewReader(string(b))) })
	if out == "" {
		return nil
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(out), &m); err != nil {
		t.Fatalf("hook printed something that isn't one JSON object: %q", out)
	}
	return m
}

func contextOf(t *testing.T, m map[string]any, event string) string {
	t.Helper()
	h, ok := m["hookSpecificOutput"].(map[string]any)
	if !ok || h["hookEventName"] != event {
		t.Fatalf("want hookSpecificOutput for %s, got %v", event, m)
	}
	return h["additionalContext"].(string)
}

func TestHooksTeachTheToolsAndDeliverNotesFromParallelSessions(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_SERVER", "")
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_NOTES", "")
	t.Setenv("CRITERIA_SWARM", "")
	repo := gitRepo(t)
	for _, agentName := range []string{"claude", "codex"} {
		sid := "s-" + agentName
		start := hookOut(t, agentName, map[string]any{"session_id": sid, "hook_event_name": "SessionStart", "cwd": repo, "source": "startup"})
		if text := contextOf(t, start, "SessionStart"); !strings.Contains(text, "criteria_note_write") || !strings.Contains(text, "acme/shop") {
			t.Fatalf("%s SessionStart context: %q", agentName, text)
		}
		hookOut(t, agentName, map[string]any{"session_id": sid, "hook_event_name": "UserPromptSubmit", "cwd": repo, "prompt": "add CSV export to orders"})
	}
	// Another session, in parallel, discovers something about the same task.
	notes.Open(home).Add(notes.Note{Repo: "acme/shop", Kind: "pitfall", Text: "orders CSV export tests need TZ=UTC",
		Scope: "swarm", SessionID: "s-other", Agent: "codex"}, time.Now())

	tool := map[string]any{"session_id": "s-claude", "hook_event_name": "PostToolUse", "cwd": repo,
		"tool_name": "Read", "tool_input": map[string]any{"file_path": repo + "/orders/export.go"}, "tool_response": map[string]any{}}
	got := contextOf(t, hookOut(t, "claude", tool), "PostToolUse")
	if !strings.Contains(got, "TZ=UTC") || !strings.Contains(got, "unverified") {
		t.Fatalf("PostToolUse delivery: %q", got)
	}
	if again := hookOut(t, "claude", tool); again != nil {
		t.Fatalf("delivered twice: %v", again)
	}
	tool["session_id"] = "s-codex"
	if got := contextOf(t, hookOut(t, "codex", tool), "PostToolUse"); !strings.Contains(got, "TZ=UTC") {
		t.Fatalf("Codex delivery: %q", got)
	}
	// Everything was still recorded.
	if n := len(spool(t, home)); n < 6 {
		t.Fatalf("%d records spooled", n)
	}
}

func TestHooksStaySilentWithNotesOffOrOutsideARepository(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_SERVER", "")
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_SWARM", "")
	repo := gitRepo(t)
	t.Setenv("CRITERIA_NOTES", "0")
	if m := hookOut(t, "claude", map[string]any{"session_id": "s1", "hook_event_name": "SessionStart", "cwd": repo}); m != nil {
		t.Fatalf("CRITERIA_NOTES=0 printed %v", m)
	}
	t.Setenv("CRITERIA_NOTES", "")
	if m := hookOut(t, "claude", map[string]any{"session_id": "s2", "hook_event_name": "SessionStart", "cwd": t.TempDir()}); m != nil {
		t.Fatalf("outside a repository printed %v", m)
	}
	if m := hookOut(t, "claude", map[string]any{"session_id": "s3", "hook_event_name": "PreToolUse", "cwd": repo, "tool_name": "Bash"}); m != nil {
		t.Fatalf("PreToolUse printed %v", m)
	}
}

func TestInstallRegistersTheMCPServerWithTheAgentsOwnCLI(t *testing.T) {
	var calls [][]string
	run := func(name string, args ...string) error {
		calls = append(calls, append([]string{name}, args...))
		return nil
	}
	found := func(string) bool { return true }
	var out bytes.Buffer
	registerMCP(&out, "claude", "user", "/bin/criteria", run, found)
	registerMCP(&out, "claude", "project", "/bin/criteria", run, found)
	registerMCP(&out, "codex", "user", "/bin/criteria", run, found)
	unregisterMCP(&out, "claude", "user", run, found)
	unregisterMCP(&out, "codex", "user", run, found)
	want := [][]string{
		{"claude", "mcp", "remove", "--scope", "user", "criteria"},
		{"claude", "mcp", "add", "--scope", "user", "criteria", "--", "/bin/criteria", "mcp"},
		{"claude", "mcp", "remove", "--scope", "project", "criteria"},
		{"claude", "mcp", "add", "--scope", "project", "criteria", "--", "/bin/criteria", "mcp"},
		{"codex", "mcp", "remove", "criteria"},
		{"codex", "mcp", "add", "criteria", "--", "/bin/criteria", "mcp"},
		{"claude", "mcp", "remove", "--scope", "user", "criteria"},
		{"codex", "mcp", "remove", "criteria"},
	}
	if !reflect.DeepEqual(calls, want) {
		t.Fatalf("calls\n%v\nwant\n%v", calls, want)
	}
	// Without the agent's CLI: a hint, not an error; nothing run.
	calls, out = nil, bytes.Buffer{}
	registerMCP(&out, "claude", "user", "/bin/criteria", run, func(string) bool { return false })
	if len(calls) != 0 || !strings.Contains(out.String(), "claude mcp add --scope user criteria -- /bin/criteria mcp") {
		t.Fatalf("without claude: calls %v, printed %q", calls, out.String())
	}
}

func TestClaudePostToolUseRunsSyncSoItCanDeliverNotes(t *testing.T) {
	for _, e := range claude.Events {
		if e.Name == "PostToolUse" && (e.Async || e.Timeout != 5) {
			t.Fatalf("PostToolUse: async %v, timeout %d; want sync, 5 s", e.Async, e.Timeout)
		}
	}
}
