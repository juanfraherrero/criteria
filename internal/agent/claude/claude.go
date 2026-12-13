// Package claude installs thought's hooks in Claude Code's settings.json.
package claude

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/Joaco-gavernet/thought/internal/agent"
	"github.com/Joaco-gavernet/thought/internal/agent/hooks"
)

// Name is the agent name in commands: `thought hook claude`.
const Name = "claude"

// Events are every hook event thought records. SessionStart and SessionEnd run
// synchronously: the session is starting or closing, and an async hook could
// be cut off on exit.
var Events = []hooks.Event{
	{Name: "SessionStart", Timeout: 15},
	{Name: "UserPromptSubmit", Async: true, Timeout: 30},
	{Name: "PreToolUse", Matcher: "*", Async: true, Timeout: 30},
	{Name: "PostToolUse", Matcher: "*", Async: true, Timeout: 30},
	{Name: "PostToolUseFailure", Matcher: "*", Async: true, Timeout: 30},
	{Name: "PermissionRequest", Matcher: "*", Async: true, Timeout: 30},
	{Name: "PermissionDenied", Matcher: "*", Async: true, Timeout: 30},
	{Name: "Notification", Async: true, Timeout: 30},
	{Name: "Stop", Async: true, Timeout: 30},
	{Name: "StopFailure", Async: true, Timeout: 30},
	{Name: "SubagentStart", Async: true, Timeout: 30},
	{Name: "SubagentStop", Async: true, Timeout: 30},
	{Name: "PreCompact", Async: true, Timeout: 30},
	{Name: "PostCompact", Async: true, Timeout: 30},
	{Name: "SessionEnd", Timeout: 15},
}

// Agent is Claude Code.
type Agent struct{}

var _ agent.Agent = Agent{}

func (Agent) Name() string { return Name }

// SettingsPath: ~/.claude/settings.json for the user ($CLAUDE_CONFIG_DIR when
// set), .claude/settings.json in cwd for the project.
func (Agent) SettingsPath(scope agent.Scope, cwd string) (string, error) {
	switch scope {
	case agent.ScopeProject:
		return filepath.Join(cwd, ".claude", "settings.json"), nil
	case agent.ScopeUser, "":
		if dir := os.Getenv("CLAUDE_CONFIG_DIR"); dir != "" {
			return filepath.Join(dir, "settings.json"), nil
		}
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(home, ".claude", "settings.json"), nil
	}
	return "", fmt.Errorf("unknown scope %q (user or project)", scope)
}

// TranscriptEvents: after these, Claude Code has written new lines to the
// session transcript.
func (Agent) TranscriptEvents() map[string]bool {
	return map[string]bool{
		"UserPromptSubmit": true, "PostToolUse": true, "PostToolUseFailure": true,
		"Stop": true, "StopFailure": true, "SubagentStop": true, "PostCompact": true, "SessionEnd": true,
	}
}

var config = hooks.Config{Name: Name, Events: Events}

func (Agent) Install(path, exe string, opts agent.InstallOptions) error {
	return config.Install(path, exe, opts)
}
func (Agent) Installed(path string) ([]string, error) { return config.Installed(path) }
func (Agent) Uninstall(path string) error             { return config.Uninstall(path) }
