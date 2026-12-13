package main

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Joaco-gavernet/thought/internal/event"
	"github.com/Joaco-gavernet/thought/internal/store"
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
	t.Setenv("THOUGHT_HOME", home)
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

func TestHookStoresEventAndTranscript(t *testing.T) {
	home := t.TempDir()
	t.Setenv("THOUGHT_HOME", home)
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
