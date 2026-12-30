// Package harness answers the server's model calls with the developer's own
// coding agent when the server has no API key (docs/insight-pipeline.md →
// Without API keys): `claude -p` with a JSON Schema, or `codex exec`.
// Each call runs in an empty temporary directory, with no tools, and with
// CRITERIA_RECORD=0 so Criteria doesn't record its own analysis.
package harness

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// Job is one model call, as GET-ting /v1/analysis/harness/next returns it.
type Job struct {
	ID     string          `json:"id"`
	Model  string          `json:"model"`
	System string          `json:"system"`
	Prompt string          `json:"prompt"`
	Schema json.RawMessage `json:"schema"`
}

// Usage is what the agent reports it spent.
type Usage struct {
	Model        string `json:"model,omitempty"`
	InputTokens  int    `json:"inputTokens"`
	OutputTokens int    `json:"outputTokens"`
}

// Exec runs a program in dir with stdin and env and returns its stdout.
type Exec func(ctx context.Context, dir, name string, args []string, stdin string, env []string) ([]byte, error)

// RealExec runs the program; stderr's tail goes into the error.
func RealExec(ctx context.Context, dir, name string, args []string, stdin string, env []string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir = dir
	cmd.Env = env
	cmd.Stdin = strings.NewReader(stdin)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if len(msg) > 500 {
			msg = msg[len(msg)-500:]
		}
		return stdout.Bytes(), fmt.Errorf("%s: %w: %s", name, err, msg)
	}
	return stdout.Bytes(), nil
}

// Agents in the order Detect tries them.
var Agents = []string{"claude", "codex"}

// Detect picks the agent: CRITERIA_HARNESS if set, else the first on PATH.
func Detect(lookPath func(string) (string, error)) (string, error) {
	if a := strings.TrimSpace(os.Getenv("CRITERIA_HARNESS")); a != "" {
		for _, known := range Agents {
			if a == known {
				if _, err := lookPath(a); err != nil {
					return "", fmt.Errorf("CRITERIA_HARNESS=%s, but %s is not on PATH", a, a)
				}
				return a, nil
			}
		}
		return "", fmt.Errorf("CRITERIA_HARNESS=%q: use claude or codex", a)
	}
	for _, a := range Agents {
		if _, err := lookPath(a); err == nil {
			return a, nil
		}
	}
	return "", errors.New("neither claude nor codex is on PATH")
}

// Runner answers jobs with one agent.
type Runner struct {
	Agent string // claude | codex
	Exec  Exec
}

// ModelAlias maps the server's model ids to the agent CLI's aliases.
func ModelAlias(model string) string {
	for _, a := range []string{"haiku", "sonnet", "opus"} {
		if strings.Contains(model, a) {
			return a
		}
	}
	return ""
}

// childEnv is this process's environment with Criteria off for the child.
func childEnv() []string {
	env := make([]string, 0, len(os.Environ())+3)
	for _, kv := range os.Environ() {
		if strings.HasPrefix(kv, "CRITERIA_RECORD=") || strings.HasPrefix(kv, "CRITERIA_NOTES=") || strings.HasPrefix(kv, "CRITERIA_ADVISE=") {
			continue
		}
		env = append(env, kv)
	}
	return append(env, "CRITERIA_RECORD=0", "CRITERIA_NOTES=0", "CRITERIA_ADVISE=0")
}

// Run answers job. feedback, when not empty, says why the last answer was
// rejected; it's appended to the prompt.
func (r Runner) Run(ctx context.Context, job Job, feedback string) (json.RawMessage, Usage, error) {
	dir, err := os.MkdirTemp("", "criteria-harness-")
	if err != nil {
		return nil, Usage{}, err
	}
	defer os.RemoveAll(dir)
	prompt := job.Prompt
	if feedback != "" {
		prompt += "\n\nYour previous answer was rejected:\n" + feedback + "\nAnswer again, matching the schema exactly."
	}
	switch r.Agent {
	case "claude":
		return r.claude(ctx, dir, job, prompt)
	case "codex":
		return r.codex(ctx, dir, job, prompt)
	}
	return nil, Usage{}, fmt.Errorf("unknown harness %q", r.Agent)
}

func (r Runner) claude(ctx context.Context, dir string, job Job, prompt string) (json.RawMessage, Usage, error) {
	args := []string{"-p", "--output-format", "json", "--tools", "", "--no-session-persistence",
		"--system-prompt", job.System, "--json-schema", string(job.Schema)}
	if m := ModelAlias(job.Model); m != "" {
		args = append(args, "--model", m)
	}
	out, err := r.Exec(ctx, dir, "claude", args, prompt, childEnv())
	if err != nil {
		return nil, Usage{}, err
	}
	var res struct {
		IsError          bool            `json:"is_error"`
		Result           string          `json:"result"`
		StructuredOutput json.RawMessage `json:"structured_output"`
		Usage            struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(out, &res); err != nil {
		return nil, Usage{}, fmt.Errorf("claude printed no JSON result: %w", err)
	}
	if res.IsError {
		return nil, Usage{}, fmt.Errorf("claude: %s", truncate(res.Result, 300))
	}
	u := Usage{Model: "claude:" + ModelAlias(job.Model), InputTokens: res.Usage.InputTokens, OutputTokens: res.Usage.OutputTokens}
	if len(res.StructuredOutput) > 0 && string(res.StructuredOutput) != "null" {
		return res.StructuredOutput, u, nil
	}
	o, err := ExtractJSON(res.Result)
	return o, u, err
}

func (r Runner) codex(ctx context.Context, dir string, job Job, prompt string) (json.RawMessage, Usage, error) {
	last := filepath.Join(dir, "answer.txt")
	full := job.System + "\n\n" + prompt +
		"\n\nReply with only one JSON object that matches this JSON Schema, no other text:\n" + string(job.Schema)
	args := []string{"exec", "--skip-git-repo-check", "--sandbox", "read-only", "--ephemeral",
		"--color", "never", "-o", last, "-"}
	if _, err := r.Exec(ctx, dir, "codex", args, full, childEnv()); err != nil {
		return nil, Usage{}, err
	}
	b, err := os.ReadFile(last)
	if err != nil {
		return nil, Usage{}, fmt.Errorf("codex wrote no answer: %w", err)
	}
	o, err := ExtractJSON(string(b))
	return o, Usage{Model: "codex"}, err
}

// ExtractJSON finds the JSON object in an agent's text answer: the whole
// text, a ```json fence, or the first balanced {...}.
func ExtractJSON(s string) (json.RawMessage, error) {
	s = strings.TrimSpace(s)
	if json.Valid([]byte(s)) && strings.HasPrefix(s, "{") {
		return json.RawMessage(s), nil
	}
	if i := strings.Index(s, "```"); i >= 0 {
		rest := s[i+3:]
		rest = strings.TrimPrefix(rest, "json")
		if j := strings.Index(rest, "```"); j >= 0 {
			if c := strings.TrimSpace(rest[:j]); json.Valid([]byte(c)) {
				return json.RawMessage(c), nil
			}
		}
	}
	for start := strings.Index(s, "{"); start >= 0; {
		depth, inStr, esc := 0, false, false
		for i := start; i < len(s); i++ {
			c := s[i]
			switch {
			case esc:
				esc = false
			case inStr && c == '\\':
				esc = true
			case c == '"':
				inStr = !inStr
			case !inStr && c == '{':
				depth++
			case !inStr && c == '}':
				depth--
				if depth == 0 {
					if c := s[start : i+1]; json.Valid([]byte(c)) {
						return json.RawMessage(c), nil
					}
					i = len(s)
				}
			}
		}
		next := strings.Index(s[start+1:], "{")
		if next < 0 {
			break
		}
		start += 1 + next
	}
	return nil, fmt.Errorf("no JSON object in the answer: %s", truncate(s, 200))
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}
