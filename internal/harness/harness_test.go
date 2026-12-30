package harness

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type call struct {
	dir, name string
	args      []string
	stdin     string
	env       []string
}

func fakeExec(calls *[]call, stdout string, write func(args []string)) Exec {
	return func(_ context.Context, dir, name string, args []string, stdin string, env []string) ([]byte, error) {
		*calls = append(*calls, call{dir, name, args, stdin, env})
		if write != nil {
			write(args)
		}
		return []byte(stdout), nil
	}
}

func argAfter(args []string, flag string) string {
	for i, a := range args {
		if a == flag && i+1 < len(args) {
			return args[i+1]
		}
	}
	return ""
}

func job() Job {
	return Job{ID: "j", Model: "claude-sonnet-5-5", System: "You analyze.", Prompt: "the digest", Schema: json.RawMessage(`{"type":"object"}`)}
}

func TestClaudeGetsTheSchemaNoToolsAndCriteriaOff(t *testing.T) {
	t.Setenv("CRITERIA_RECORD", "1")
	var calls []call
	r := Runner{Agent: "claude", Exec: fakeExec(&calls,
		`{"type":"result","is_error":false,"result":"{}","structured_output":{"category":"ux"},"usage":{"input_tokens":120,"output_tokens":30}}`, nil)}
	out, u, err := r.Run(context.Background(), job(), "")
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != `{"category":"ux"}` || u.InputTokens != 120 || u.OutputTokens != 30 || u.Model != "claude:sonnet" {
		t.Fatalf("out %s usage %+v", out, u)
	}
	c := calls[0]
	if c.name != "claude" || argAfter(c.args, "--json-schema") != `{"type":"object"}` || argAfter(c.args, "--model") != "sonnet" ||
		argAfter(c.args, "--system-prompt") != "You analyze." || argAfter(c.args, "--tools") != "" || c.stdin != "the digest" {
		t.Fatalf("call: %+v", c)
	}
	env := strings.Join(c.env, "\n")
	if !strings.Contains(env, "CRITERIA_RECORD=0") || strings.Contains(env, "CRITERIA_RECORD=1") {
		t.Fatal("Criteria would record its own analysis")
	}
	if _, err := os.Stat(c.dir); !os.IsNotExist(err) {
		t.Fatal("the empty working directory wasn't removed")
	}
	if wd, _ := os.Getwd(); c.dir == wd {
		t.Fatal("ran in the current directory")
	}
}

func TestClaudeFeedbackAndFailures(t *testing.T) {
	var calls []call
	r := Runner{Agent: "claude", Exec: fakeExec(&calls, `{"is_error":false,"result":"Sure: {\"name\":\"x\"}"}`, nil)}
	out, _, err := r.Run(context.Background(), job(), "✖ name: Required")
	if err != nil || string(out) != `{"name":"x"}` {
		t.Fatalf("fallback to the text answer: %s %v", out, err)
	}
	if !strings.Contains(calls[0].stdin, "rejected:\n✖ name: Required") {
		t.Fatalf("feedback missing: %q", calls[0].stdin)
	}

	r = Runner{Agent: "claude", Exec: fakeExec(&calls, `{"is_error":true,"result":"Credit balance is too low"}`, nil)}
	if _, _, err := r.Run(context.Background(), job(), ""); err == nil || !strings.Contains(err.Error(), "Credit balance") {
		t.Fatalf("err: %v", err)
	}
	r = Runner{Agent: "claude", Exec: func(context.Context, string, string, []string, string, []string) ([]byte, error) {
		return nil, errors.New("exit status 1")
	}}
	if _, _, err := r.Run(context.Background(), job(), ""); err == nil {
		t.Fatal("a failed claude must be an error")
	}
}

func TestCodexReadsItsLastMessage(t *testing.T) {
	var calls []call
	r := Runner{Agent: "codex", Exec: fakeExec(&calls, "", func(args []string) {
		os.WriteFile(argAfter(args, "-o"), []byte("```json\n{\"name\":\"y\"}\n```"), 0o600)
	})}
	out, u, err := r.Run(context.Background(), job(), "")
	if err != nil || string(out) != `{"name":"y"}` || u.Model != "codex" {
		t.Fatalf("out %s %v %+v", out, err, u)
	}
	c := calls[0]
	if c.name != "codex" || c.args[0] != "exec" || argAfter(c.args, "--sandbox") != "read-only" ||
		!strings.HasPrefix(c.stdin, "You analyze.") || !strings.Contains(c.stdin, `JSON Schema, no other text:`+"\n"+`{"type":"object"}`) {
		t.Fatalf("call: %+v", c)
	}
	if filepath.Dir(argAfter(c.args, "-o")) != c.dir {
		t.Fatal("answer file outside the temp dir")
	}
}

func TestDetectPrefersClaudeAndHonoursCRITERIA_HARNESS(t *testing.T) {
	has := func(names ...string) func(string) (string, error) {
		return func(n string) (string, error) {
			for _, x := range names {
				if x == n {
					return "/bin/" + n, nil
				}
			}
			return "", errors.New("not found")
		}
	}
	t.Setenv("CRITERIA_HARNESS", "")
	if a, _ := Detect(has("codex", "claude")); a != "claude" {
		t.Fatalf("got %q", a)
	}
	if a, _ := Detect(has("codex")); a != "codex" {
		t.Fatalf("got %q", a)
	}
	if _, err := Detect(has()); err == nil {
		t.Fatal("no agent must be an error")
	}
	t.Setenv("CRITERIA_HARNESS", "codex")
	if a, _ := Detect(has("codex", "claude")); a != "codex" {
		t.Fatalf("got %q", a)
	}
	t.Setenv("CRITERIA_HARNESS", "gemini")
	if _, err := Detect(has("claude")); err == nil {
		t.Fatal("an unknown harness must be an error")
	}
}

func TestExtractJSONAndModelAlias(t *testing.T) {
	for in, want := range map[string]string{
		`{"a":1}`:                            `{"a":1}`,
		"Here:\n```json\n{\"a\":2}\n```\n":   `{"a":2}`,
		`Answer {"a":"}{"} done`:             `{"a":"}{"}`,
		`{oops} then {"a":3}`:                `{"a":3}`,
		`{"a":{"b":[1,2]},"c":"\"q\""} tail`: `{"a":{"b":[1,2]},"c":"\"q\""}`,
	} {
		got, err := ExtractJSON(in)
		if err != nil || string(got) != want {
			t.Fatalf("%q: got %s, %v", in, got, err)
		}
	}
	if _, err := ExtractJSON("no json here"); err == nil {
		t.Fatal("expected an error")
	}
	for in, want := range map[string]string{"claude-haiku-5-5": "haiku", "claude-sonnet-5-5": "sonnet", "claude-opus-5-5": "opus", "gpt-x": ""} {
		if got := ModelAlias(in); got != want {
			t.Fatalf("%s: %q", in, got)
		}
	}
}
