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
	"os/exec"
	"regexp"
	"strings"
	"time"

	"github.com/Joaco-gavernet/thought/internal/config"
)

// Timeout bounds the whole request: past it the prompt goes on without advice.
const Timeout = 2 * time.Second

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
}

type response struct {
	AdditionalContext string `json:"additionalContext"`
}

// Enabled is false when THOUGHT_ADVISE=0: the hook records as usual but never
// asks (one side of a with/without comparison, or to turn it off).
func Enabled() bool { return os.Getenv("THOUGHT_ADVISE") != "0" }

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
func ClaudeOutput(text string) []byte {
	b, _ := json.Marshal(map[string]any{
		"hookSpecificOutput": map[string]string{
			"hookEventName":     "UserPromptSubmit",
			"additionalContext": text,
		},
	})
	return append(b, '\n')
}

// Git returns the repository (owner/name of the origin remote) and branch of
// dir, or empty strings when it isn't a repository or git takes too long.
func Git(dir string) (repo, branch string) {
	if dir == "" {
		return "", ""
	}
	run := func(args ...string) string {
		ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
		defer cancel()
		out, err := exec.CommandContext(ctx, "git", append([]string{"-C", dir}, args...)...).Output()
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(out))
	}
	branch = run("rev-parse", "--abbrev-ref", "HEAD")
	return RepoName(run("remote", "get-url", "origin")), branch
}

var remote = regexp.MustCompile(`[:/]([^/:]+)/([^/]+?)(?:\.git)?/?$`)

// RepoName turns a remote URL (ssh or https) into owner/name.
func RepoName(url string) string {
	m := remote.FindStringSubmatch(strings.TrimSpace(url))
	if m == nil {
		return ""
	}
	return m[1] + "/" + m[2]
}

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
