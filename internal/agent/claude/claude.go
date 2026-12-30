// Package claude installs Criteria's hooks in Claude Code's settings.json.
package claude

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/juanfraherrero/criteria/internal/agent"
	"github.com/juanfraherrero/criteria/internal/agent/hooks"
)

// Name is the agent name in commands: `criteria hook claude`.
const Name = "claude"

// Events are every hook event Criteria records. SessionStart and SessionEnd run
// synchronously: the session is starting or closing, and an async hook could
// be cut off on exit. UserPromptSubmit runs synchronously too: only a sync
// hook can add context to the prompt (internal/advise), and it waits at most
// advise.Timeout for the server. PostToolUse runs synchronously so it can
// deliver live notes from parallel sessions (docs/live-notes.md); it reads
// only local files, and gets 5 s like Codex's.
var Events = claudeEvents()

var sync = map[string]bool{"SessionStart": true, "SessionEnd": true, "UserPromptSubmit": true, "PostToolUse": true}

func claudeEvents() []hooks.Event {
	events := append(hooks.BasicEvents(),
		hooks.Event{Name: "PostToolUseFailure"}, hooks.Event{Name: "PermissionDenied"},
		hooks.Event{Name: "Notification"}, hooks.Event{Name: "StopFailure"},
	)
	for i := range events {
		event := &events[i]
		event.Async = !sync[event.Name]
		switch {
		case event.Async:
			event.Timeout = 30
		case event.Name == "PostToolUse":
			event.Timeout = 5
		default:
			event.Timeout = 15
		}
	}
	return events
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
