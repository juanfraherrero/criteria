package main

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/juanfraherrero/criteria/internal/advise"
	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/event"
	"github.com/juanfraherrero/criteria/internal/sender"
	"github.com/juanfraherrero/criteria/internal/store"
)

// captureStdout runs fn and returns what it printed to stdout.
func captureStdout(t *testing.T, fn func()) string {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	old := os.Stdout
	os.Stdout = w
	fn()
	w.Close()
	os.Stdout = old
	b, _ := io.ReadAll(r)
	return string(b)
}

func spool(t *testing.T, home string) []event.Record {
	t.Helper()
	f, err := os.Open(filepath.Join(home, store.SpoolFile))
	if err != nil {
		return nil
	}
	defer f.Close()
	var out []event.Record
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1024*1024), 64*1024*1024)
	for sc.Scan() {
		var r event.Record
		if err := json.Unmarshal(sc.Bytes(), &r); err != nil {
			t.Fatalf("spool line is not JSON: %v", err)
		}
		out = append(out, r)
	}
	return out
}

func TestHookNeverFailsNorPrints(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	for _, in := range []string{"", "not json", `{"no_event":true}`, `[1,2]`} {
		var code int
		out := captureStdout(t, func() { code = runHook([]string{"claude"}, strings.NewReader(in)) })
		if code != 0 || out != "" {
			t.Errorf("input %q: exit %d, stdout %q; want 0 and nothing", in, code, out)
		}
	}
	if code := runHook([]string{"nope"}, strings.NewReader(`{}`)); code != 0 {
		t.Errorf("unknown agent: exit %d", code)
	}
	if recs := spool(t, home); len(recs) != 0 {
		t.Errorf("bad input must not be stored, got %d records", len(recs))
	}
	if b, _ := os.ReadFile(filepath.Join(home, errorsLog)); !strings.Contains(string(b), "not JSON") {
		t.Errorf("errors.log should explain the bad input, got %q", b)
	}
}

func TestHookRecordsNothingWithCRITERIA_RECORD0(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_RECORD", "0")
	in := `{"session_id":"s1","hook_event_name":"SessionStart","cwd":"/tmp"}`
	var code int
	out := captureStdout(t, func() { code = runHook([]string{"claude"}, strings.NewReader(in)) })
	if code != 0 || out != "" {
		t.Fatalf("exit %d, stdout %q", code, out)
	}
	if recs := spool(t, home); len(recs) != 0 {
		t.Fatalf("recorded %d records", len(recs))
	}
	t.Setenv("CRITERIA_RECORD", "")
	captureStdout(t, func() { runHook([]string{"claude"}, strings.NewReader(in)) })
	if recs := spool(t, home); len(recs) != 1 {
		t.Fatalf("without the variable: %d records", len(recs))
	}
}

func TestHookStoresEventAndTranscript(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	tr := filepath.Join(t.TempDir(), "sess.jsonl")
	os.WriteFile(tr, []byte("{\"type\":\"user\",\"uuid\":\"u1\"}\n{\"type\":\"assistant\",\"uuid\":\"a1\"}\n"), 0o600)

	payload := func(ev string) string {
		b, _ := json.Marshal(map[string]any{
			"session_id": "s1", "hook_event_name": ev, "transcript_path": tr, "cwd": "/w",
			"tool_name": "Bash", "tool_use_id": "t1",
		})
		return string(b)
	}
	out := captureStdout(t, func() {
		runHook([]string{"claude"}, strings.NewReader(payload("PreToolUse")))  // no transcript read
		runHook([]string{"claude"}, strings.NewReader(payload("PostToolUse"))) // reads 2 lines
		runHook([]string{"claude"}, strings.NewReader(payload("Stop")))        // nothing new
	})
	if out != "" {
		t.Errorf("hook printed %q", out)
	}
	recs := spool(t, home)
	var kinds []string
	for _, r := range recs {
		kinds = append(kinds, r.Kind+":"+r.Event)
		if r.SessionID != "s1" || r.Agent != "claude" {
			t.Errorf("record %+v", r)
		}
	}
	want := "hook:PreToolUse hook:PostToolUse transcript:PostToolUse transcript:PostToolUse hook:Stop"
	if got := strings.Join(kinds, " "); got != want {
		t.Errorf("spool\n got %s\nwant %s", got, want)
	}
	if recs[1].ToolName != "Bash" || recs[1].ToolUseID != "t1" || len(recs[1].Payload) == 0 {
		t.Errorf("hook record fields %+v", recs[1])
	}
	if string(recs[2].Line) != `{"type":"user","uuid":"u1"}` || recs[2].Source != tr {
		t.Errorf("transcript record %+v", recs[2])
	}
}

func TestCodexDraftTurn(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CODEX_HOME", t.TempDir())
	tr := filepath.Join(t.TempDir(), "rollout.jsonl")
	if err := os.WriteFile(tr, []byte(`{"type":"session_meta","payload":{"id":"session","base_instructions":{"text":"base"}}}
{"type":"event_msg","payload":{"type":"task_started","turn_id":"earlier"}}
{"type":"response_item","payload":{"type":"message","role":"developer","content":[{"text":"other turn"}]}}
{"type":"event_msg","payload":{"type":"task_started","turn_id":"turn"}}
{"type":"response_item","payload":{"type":"message","role":"developer","content":[{"text":"this turn"}]}}
`), 0600); err != nil {
		t.Fatal(err)
	}
	send := func(name string, fields map[string]any) {
		fields["session_id"] = "session"
		fields["turn_id"] = "turn"
		fields["transcript_path"] = tr
		fields["hook_event_name"] = name
		b, err := json.Marshal(fields)
		if err != nil {
			t.Fatal(err)
		}
		if runHook([]string{"codex"}, strings.NewReader(string(b))) != 0 {
			t.Fatal("hook failed")
		}
	}
	for range 2 {
		send("UserPromptSubmit", map[string]any{"prompt": "hello"})
	}
	send("PostToolUse", map[string]any{"tool_name": "mcp__demo__read"})
	send("PostToolUse", map[string]any{"tool_name": "Read", "tool_input": map[string]string{"file_path": "/demo/SKILL.md"}})
	for range 2 {
		send("Stop", map[string]any{"last_assistant_message": "done"})
	}
	if b, err := os.ReadFile(filepath.Join(home, errorsLog)); err == nil {
		t.Fatalf("errors: %s", b)
	}
	readRecord := func(glob string) map[string]any {
		paths, err := filepath.Glob(filepath.Join(home, "turns", "*", glob))
		if err != nil || len(paths) != 1 {
			t.Fatalf("files for %s: %v, %v", glob, paths, err)
		}
		b, err := os.ReadFile(paths[0])
		if err != nil {
			t.Fatal(err)
		}
		var v map[string]any
		if err := json.Unmarshal(b, &v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	p := readRecord("prompt-submitted.v2.json")
	a := readRecord("prompt-answer.v1.*.json")
	if a["parent_id"] != p["event_id"] || a["answer"] != "done" || p["submission_id"] != "turn" {
		t.Fatalf("wrong turn linkage or content")
	}
	ctx := a["context"].(map[string]any)
	if ctx["source"] != "codex-transcript" || !reflect.DeepEqual(ctx["observed_mcp_tools"], []any{"mcp__demo__read"}) || !reflect.DeepEqual(ctx["observed_skills"], []any{"/demo/SKILL.md"}) {
		t.Fatalf("context: %v", ctx)
	}
	instructions := ctx["recorded_instructions"].([]any)
	if len(instructions) != 2 || instructions[1].(map[string]any)["text"] != "this turn" {
		t.Fatalf("instructions: %v", instructions)
	}
}

func TestHookStartsSendingOnlyWithAServer(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_SERVER", "")
	t.Setenv("CRITERIA_TOKEN", "")
	started := 0
	orig := spawnFlush
	spawnFlush = func(string) error { started++; return nil }
	t.Cleanup(func() { spawnFlush = orig })
	fire := func() {
		if runHook([]string{"claude"}, strings.NewReader(`{"session_id":"s1","hook_event_name":"Stop"}`)) != 0 {
			t.Fatal("hook failed")
		}
	}

	fire()
	if started != 0 {
		t.Fatalf("started a sender with no server configured")
	}

	if err := config.Save(home, config.Config{Server: "http://127.0.0.1:1", Token: strings.Repeat("x", 32)}); err != nil {
		t.Fatal(err)
	}
	fire()
	if started != 1 {
		t.Fatalf("started %d senders, want 1", started)
	}

	// A sender is running: it reads to the end of the spool, so no second one.
	if err := os.WriteFile(filepath.Join(home, sender.LockName+".lock"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	fire()
	if started != 1 {
		t.Fatalf("started a second sender while one runs")
	}
}

func TestCodexTurnRecordsAreSpooled(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CODEX_HOME", t.TempDir())
	tr := filepath.Join(t.TempDir(), "rollout.jsonl")
	if err := os.WriteFile(tr, []byte(`{"type":"event_msg","payload":{"type":"task_started","turn_id":"turn"}}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	send := func(name string, fields map[string]any) {
		fields["session_id"], fields["turn_id"], fields["transcript_path"], fields["hook_event_name"] = "session", "turn", tr, name
		b, _ := json.Marshal(fields)
		if runHook([]string{"codex"}, strings.NewReader(string(b))) != 0 {
			t.Fatal("hook failed")
		}
	}
	send("UserPromptSubmit", map[string]any{"prompt": "hello"})
	send("UserPromptSubmit", map[string]any{"prompt": "hello"}) // a retry: no second record
	send("Stop", map[string]any{"last_assistant_message": "done"})

	b, err := os.ReadFile(filepath.Join(home, store.SpoolFile))
	if err != nil {
		t.Fatal(err)
	}
	var turns []map[string]any
	for _, l := range strings.Split(strings.TrimSpace(string(b)), "\n") {
		var r event.Record
		if err := json.Unmarshal([]byte(l), &r); err != nil {
			t.Fatal(err)
		}
		if r.Kind == event.KindTurn {
			var p map[string]any
			if err := json.Unmarshal(r.Payload, &p); err != nil {
				t.Fatal(err)
			}
			if r.SessionID != "session" || r.Seq == 0 {
				t.Errorf("turn record %+v", r)
			}
			turns = append(turns, p)
		}
	}
	if len(turns) != 2 || turns[0]["submission_id"] != "turn" || turns[1]["parent_id"] != turns[0]["event_id"] {
		t.Fatalf("spooled turn records %v; want the prompt, then its answer", turns)
	}
}

// adviseServer is a fake ingest API: it counts /v1/advise calls and answers
// with reply (a JSON body), or with status when reply is empty.
func adviseServer(t *testing.T, status int, reply string) *int {
	t.Helper()
	calls := 0
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/advise" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		calls++
		if reply == "" {
			w.WriteHeader(status)
			return
		}
		w.Write([]byte(reply))
	}))
	t.Cleanup(s.Close)
	t.Setenv("CRITERIA_SERVER", s.URL)
	t.Setenv("CRITERIA_TOKEN", "0123456789abcdef0123456789abcdef")
	orig := spawnFlush
	spawnFlush = func(string) error { return nil }
	t.Cleanup(func() { spawnFlush = orig })
	return &calls
}

func promptPayload(event, prompt string) string {
	b, _ := json.Marshal(map[string]string{"session_id": "s1", "hook_event_name": event, "prompt": prompt})
	return string(b)
}

func TestPromptHookPrintsAdviceAndStillRecords(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_ADVISE", "")
	calls := adviseServer(t, 0, `{"additionalContext":"[criteria] tests: make test-unit"}`)
	out := captureStdout(t, func() {
		runHook([]string{"claude"}, strings.NewReader(promptPayload("UserPromptSubmit", "add a button")))
	})
	var got struct {
		HookSpecificOutput struct {
			HookEventName     string `json:"hookEventName"`
			AdditionalContext string `json:"additionalContext"`
		} `json:"hookSpecificOutput"`
	}
	if err := json.Unmarshal([]byte(out), &got); err != nil || got.HookSpecificOutput.AdditionalContext != "[criteria] tests: make test-unit" || got.HookSpecificOutput.HookEventName != "UserPromptSubmit" {
		t.Fatalf("stdout %q (%v); want the advice as UserPromptSubmit additionalContext", out, err)
	}
	if *calls != 1 {
		t.Errorf("advise called %d times", *calls)
	}
	if recs := spool(t, home); len(recs) != 1 || recs[0].Event != "UserPromptSubmit" {
		t.Errorf("the prompt must be recorded as before, got %d records", len(recs))
	}
}

func TestCodexPromptHookPrintsAdviceAndStillRecords(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CODEX_HOME", t.TempDir())
	t.Setenv("CRITERIA_ADVISE", "")
	calls := adviseServer(t, 0, `{"additionalContext":"[criteria] tests: make check"}`)
	out := captureStdout(t, func() {
		runHook([]string{"codex"}, strings.NewReader(promptPayload("UserPromptSubmit", "add a button")))
	})
	var got struct {
		HookSpecificOutput struct {
			HookEventName     string `json:"hookEventName"`
			AdditionalContext string `json:"additionalContext"`
		} `json:"hookSpecificOutput"`
	}
	if err := json.Unmarshal([]byte(out), &got); err != nil || got.HookSpecificOutput.AdditionalContext != "[criteria] tests: make check" || got.HookSpecificOutput.HookEventName != "UserPromptSubmit" {
		t.Fatalf("stdout %q (%v); want the advice as UserPromptSubmit additionalContext", out, err)
	}
	if *calls != 1 {
		t.Errorf("advise called %d times", *calls)
	}
	if recs := spool(t, home); len(recs) < 1 || recs[0].Event != "UserPromptSubmit" {
		t.Errorf("the prompt must be recorded as before, got %d records", len(recs))
	}
}

func TestCodexPromptHookStaysSilentWithoutAdviceOrOnOtherEvents(t *testing.T) {
	for name, c := range map[string]struct {
		event, advise, reply string
		wantCalls            int
	}{
		"no advice":   {event: "UserPromptSubmit", reply: `{"additionalContext":""}`, wantCalls: 1},
		"turned off":  {event: "UserPromptSubmit", advise: "0", reply: `{"additionalContext":"x"}`},
		"other event": {event: "Stop", reply: `{"additionalContext":"x"}`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("CRITERIA_HOME", t.TempDir())
			t.Setenv("CODEX_HOME", t.TempDir())
			t.Setenv("CRITERIA_ADVISE", c.advise)
			calls := adviseServer(t, 0, c.reply)
			var code int
			out := captureStdout(t, func() {
				code = runHook([]string{"codex"}, strings.NewReader(promptPayload(c.event, "p")))
			})
			if code != 0 || out != "" || *calls != c.wantCalls {
				t.Fatalf("exit %d, stdout %q, %d calls; want 0, nothing, %d calls", code, out, *calls, c.wantCalls)
			}
		})
	}
}

func TestPromptHookStaysSilentWithoutAdvice(t *testing.T) {
	cases := map[string]struct {
		status        int
		reply, advise string
		event, prompt string
		wantCalls     int
	}{
		"turned off":        {reply: `{"additionalContext":"x"}`, advise: "0", event: "UserPromptSubmit", prompt: "p", wantCalls: 0},
		"server without it": {status: 404, event: "UserPromptSubmit", prompt: "p", wantCalls: 1},
		"server error":      {status: 500, event: "UserPromptSubmit", prompt: "p", wantCalls: 1},
		"no advice":         {reply: `{"additionalContext":""}`, event: "UserPromptSubmit", prompt: "p", wantCalls: 1},
		"harness prompt":    {reply: `{"additionalContext":"x"}`, event: "UserPromptSubmit", prompt: "<task-notification>done</task-notification>", wantCalls: 0},
		"other events":      {reply: `{"additionalContext":"x"}`, event: "PreToolUse", prompt: "p", wantCalls: 0},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			home := t.TempDir()
			t.Setenv("CRITERIA_HOME", home)
			t.Setenv("CRITERIA_ADVISE", c.advise)
			calls := adviseServer(t, c.status, c.reply)
			var code int
			out := captureStdout(t, func() {
				code = runHook([]string{"claude"}, strings.NewReader(promptPayload(c.event, c.prompt)))
			})
			if code != 0 || out != "" || *calls != c.wantCalls {
				t.Fatalf("exit %d, stdout %q, %d calls; want 0, nothing, %d calls", code, out, *calls, c.wantCalls)
			}
			if recs := spool(t, home); len(recs) != 1 {
				t.Errorf("the event must be recorded, got %d records", len(recs))
			}
		})
	}
}

func TestPromptHookWithTheServerDown(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_ADVISE", "")
	t.Setenv("CRITERIA_SERVER", "http://127.0.0.1:1")
	t.Setenv("CRITERIA_TOKEN", "0123456789abcdef0123456789abcdef")
	orig := spawnFlush
	spawnFlush = func(string) error { return nil }
	t.Cleanup(func() { spawnFlush = orig })
	var code int
	out := captureStdout(t, func() {
		code = runHook([]string{"claude"}, strings.NewReader(promptPayload("UserPromptSubmit", "p")))
	})
	if code != 0 || out != "" {
		t.Fatalf("exit %d, stdout %q; want 0 and nothing", code, out)
	}
	if b, _ := os.ReadFile(filepath.Join(home, errorsLog)); !strings.Contains(string(b), "advise") {
		t.Errorf("errors.log %q; want the advise failure", b)
	}
}

func TestHookRecordsWhereTheSessionStandsInGit(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_SERVER", "")
	t.Setenv("CRITERIA_TOKEN", "")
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
	for _, name := range []string{"SessionStart", "UserPromptSubmit", "PreToolUse"} {
		b, _ := json.Marshal(map[string]string{"session_id": "s1", "hook_event_name": name, "cwd": repo, "prompt": "p"})
		runHook([]string{"claude"}, strings.NewReader(string(b)))
	}
	recs := spool(t, home)
	if len(recs) != 3 {
		t.Fatalf("%d records", len(recs))
	}
	for _, r := range recs[:2] {
		if r.Git == nil || r.Git.Repo != "acme/shop" || r.Git.Branch != "feat/export" || len(r.Git.Commit) != 40 {
			t.Errorf("%s: git %+v", r.Event, r.Git)
		}
	}
	if recs[2].Git != nil {
		t.Errorf("PreToolUse must not run git, got %+v", recs[2].Git)
	}
}

func TestPromptHookSendsTheAdviseMode(t *testing.T) {
	for env, want := range map[string]string{"": "ask", "assume": "assume"} {
		home := t.TempDir()
		t.Setenv("CRITERIA_HOME", home)
		t.Setenv("CRITERIA_ADVISE", "")
		t.Setenv("CRITERIA_ADVISE_MODE", env)
		var mode string
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Mode string `json:"mode"`
			}
			json.NewDecoder(r.Body).Decode(&in)
			mode = in.Mode
			w.WriteHeader(http.StatusNoContent)
		}))
		t.Cleanup(s.Close)
		t.Setenv("CRITERIA_SERVER", s.URL)
		t.Setenv("CRITERIA_TOKEN", "0123456789abcdef0123456789abcdef")
		orig := spawnFlush
		spawnFlush = func(string) error { return nil }
		t.Cleanup(func() { spawnFlush = orig })
		runHook([]string{"claude"}, strings.NewReader(promptPayload("UserPromptSubmit", "add a button")))
		if mode != want {
			t.Errorf("CRITERIA_ADVISE_MODE=%q: server got mode %q, want %q", env, mode, want)
		}
	}
}

func TestPromptHookSendsTheEvalMarkerToAdvise(t *testing.T) {
	cases := map[string]struct {
		of, side string
		want     *advise.Eval
	}{
		"with":    {"orig-1", "with", &advise.Eval{Of: "orig-1", Side: "with"}},
		"invalid": {"orig-1", "both", nil},
		"unset":   {"", "", nil},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			t.Setenv("CRITERIA_HOME", t.TempDir())
			t.Setenv("CRITERIA_ADVISE", "")
			t.Setenv("CRITERIA_EVAL_OF", c.of)
			t.Setenv("CRITERIA_EVAL_SIDE", c.side)
			var got advise.Request
			s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				json.NewDecoder(r.Body).Decode(&got)
				w.WriteHeader(http.StatusNoContent)
			}))
			t.Cleanup(s.Close)
			t.Setenv("CRITERIA_SERVER", s.URL)
			t.Setenv("CRITERIA_TOKEN", "0123456789abcdef0123456789abcdef")
			orig := spawnFlush
			spawnFlush = func(string) error { return nil }
			t.Cleanup(func() { spawnFlush = orig })
			runHook([]string{"claude"}, strings.NewReader(promptPayload("UserPromptSubmit", "add a button")))
			if (got.Eval == nil) != (c.want == nil) || (c.want != nil && *got.Eval != *c.want) {
				t.Errorf("server got eval %+v, want %+v", got.Eval, c.want)
			}
		})
	}
}

func TestHookAttachesTheEvalMarkerOnlyWhenBothVarsAreValid(t *testing.T) {
	cases := map[string]struct {
		of, side string
		want     *event.Eval
	}{
		"with":         {"orig-1", "with", &event.Eval{Of: "orig-1", Side: "with"}},
		"without":      {"orig-1", "without", &event.Eval{Of: "orig-1", Side: "without"}},
		"no of":        {"", "with", nil},
		"no side":      {"orig-1", "", nil},
		"invalid side": {"orig-1", "both", nil},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			home := t.TempDir()
			t.Setenv("CRITERIA_HOME", home)
			t.Setenv("CRITERIA_SERVER", "")
			t.Setenv("CRITERIA_TOKEN", "")
			t.Setenv("CRITERIA_ADVISE", "0")
			t.Setenv("CRITERIA_EVAL_OF", c.of)
			t.Setenv("CRITERIA_EVAL_SIDE", c.side)
			for _, ev := range []string{"SessionStart", "UserPromptSubmit", "PreToolUse"} {
				runHook([]string{"claude"}, strings.NewReader(promptPayload(ev, "p")))
			}
			recs := spool(t, home)
			if len(recs) != 3 {
				t.Fatalf("%d records", len(recs))
			}
			for _, r := range recs {
				want := c.want
				if r.Event == "PreToolUse" {
					want = nil
				}
				if (r.Eval == nil) != (want == nil) || (want != nil && *r.Eval != *want) {
					t.Errorf("%s: eval %+v, want %+v", r.Event, r.Eval, want)
				}
			}
		})
	}
}
