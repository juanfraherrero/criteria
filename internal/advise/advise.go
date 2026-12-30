// Package advise asks the server what the agent should know before it starts
// on a prompt (POST /v1/advise, docs/advise-api.md). It is the one place a
// hook waits for the network: briefly, and any failure means "no advice".
package advise

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// Timeout bounds the whole request: past it the prompt goes on without advice.
// It is above the live path's Haiku call and below the hook timeout criteria
// install registers for UserPromptSubmit (15 s, internal/agent/claude).
const Timeout = 5 * time.Second

// MaxContext caps what is added to the agent's context, whatever the server says.
const MaxContext = 4000

// Request is what the server needs to pick advice for one prompt.
type Request struct {
	InstallationID string `json:"installationId"`
	Agent          string `json:"agent"`
	SessionID      string `json:"sessionId"`
	Cwd            string `json:"cwd,omitempty"`
	Repo           string `json:"repo,omitempty"`   // owner/name, from the origin remote
	Branch         string `json:"branch,omitempty"` // current branch
	Prompt         string `json:"prompt"`
	Mode           string `json:"mode"` // "ask" or "assume" (CRITERIA_ADVISE_MODE)
	// Eval is set when this session replays another for an evaluation
	// (CRITERIA_EVAL_OF/SIDE): the server answers with the original's advice
	// ("with") or none ("without").
	Eval *Eval `json:"eval,omitempty"`
}

// Eval mirrors event.Eval: the replayed session and the side.
type Eval struct {
	Of   string `json:"of"`
	Side string `json:"side"`
}

type response struct {
	AdditionalContext string `json:"additionalContext"`
}

// Enabled is false when CRITERIA_ADVISE=0: the hook records as usual but never
// asks (one side of a with/without comparison, or to turn it off).
func Enabled() bool { return os.Getenv("CRITERIA_ADVISE") != "0" }

// Mode is CRITERIA_ADVISE_MODE: "assume" or, for anything else, "ask".
func Mode() string {
	if strings.TrimSpace(os.Getenv("CRITERIA_ADVISE_MODE")) == "assume" {
		return "assume"
	}
	return "ask"
}

// Worth says whether a prompt is the developer's: the harness also submits
// prompts of its own, such as <task-notification> when a background subagent ends.
func Worth(prompt string) bool {
	p := strings.TrimSpace(prompt)
	return p != "" && !strings.HasPrefix(p, "<")
}

// Ask returns the context to add, or "" when there is none. A server without
// the endpoint (404) is no advice, not an error.
func Ask(ctx context.Context, client *http.Client, cfg config.Config, req Request) (string, error) {
	body, err := json.Marshal(req)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, Timeout)
	defer cancel()
	r, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.Server+"/v1/advise", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+cfg.Token)
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(r)
	if err != nil {
		return "", fmt.Errorf("advise: %w", err)
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusNoContent:
		return "", nil
	case resp.StatusCode != http.StatusOK:
		return "", fmt.Errorf("advise: server answered %d", resp.StatusCode)
	}
	var out response
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil {
		return "", fmt.Errorf("advise: %w", err)
	}
	return clip(strings.TrimSpace(out.AdditionalContext), MaxContext), nil
}

// ClaudeOutput is the UserPromptSubmit hook output that adds text to Claude's context.
func ClaudeOutput(text string) []byte { return ContextOutput("UserPromptSubmit", text) }

// ContextOutput is a hook's output that adds text to the agent's context, for
// the events that allow it (SessionStart, UserPromptSubmit, PostToolUse):
// the same shape in Claude Code and Codex.
func ContextOutput(event, text string) []byte {
	b, _ := json.Marshal(map[string]any{
		"hookSpecificOutput": map[string]string{
			"hookEventName":     event,
			"additionalContext": text,
		},
	})
	return append(b, '\n')
}

// CodexOutput is the UserPromptSubmit hook output that adds developer context
// in Codex: the same JSON shape as Claude's (learn.chatgpt.com/docs/hooks).
// Codex's default hook timeout is 600 s and Criteria registers 60 s for this
// event, so no change is needed for advise's 5 s.
func CodexOutput(text string) []byte { return ClaudeOutput(text) }

func clip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := n
	for cut > 0 && !utf8Start(s[cut]) {
		cut--
	}
	return s[:cut]
}

func utf8Start(b byte) bool { return b&0xC0 != 0x80 }
