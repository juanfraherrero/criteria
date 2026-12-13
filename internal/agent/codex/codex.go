// Package codex installs the prompt, tool use, and answer hooks for Codex.
package codex

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/Joaco-gavernet/thought/internal/agent"
	"github.com/Joaco-gavernet/thought/internal/agent/hooks"
)

type Agent struct{}

var config = hooks.Config{Name: "codex", Events: []hooks.Event{
	{Name: "UserPromptSubmit", Timeout: 60},
	{Name: "PostToolUse", Matcher: "^(mcp__.*|Skill|Read|Bash|exec_command)$", Timeout: 5},
	{Name: "Stop", Timeout: 60},
}}

func (Agent) Name() string { return "codex" }
func (Agent) SettingsPath(scope agent.Scope, cwd string) (string, error) {
	switch scope {
	case agent.ScopeProject:
		return filepath.Join(cwd, ".codex", "hooks.json"), nil
	case agent.ScopeUser, "":
		dir := os.Getenv("CODEX_HOME")
		if dir == "" {
			home, err := os.UserHomeDir()
			if err != nil {
				return "", err
			}
			dir = filepath.Join(home, ".codex")
		}
		return filepath.Join(dir, "hooks.json"), nil
	}
	return "", fmt.Errorf("unknown scope %q (user or project)", scope)
}
func (Agent) Install(path, exe string, opts agent.InstallOptions) error {
	if opts.ThinkingSummaries {
		return fmt.Errorf("--thinking-summaries applies to Claude Code")
	}
	return config.Install(path, exe, opts)
}
func (Agent) Installed(path string) ([]string, error) { return config.Installed(path) }
func (Agent) Uninstall(path string) error             { return config.Uninstall(path) }
func (Agent) TranscriptEvents() map[string]bool {
	return map[string]bool{"UserPromptSubmit": true, "PostToolUse": true, "Stop": true}
}
