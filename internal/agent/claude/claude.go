// Package claude installs thought's hooks in Claude Code's settings.json.
package claude

import (
	"os"
	"os/exec"
	"path/filepath"

	"github.com/Joaco-gavernet/thought/internal/agent"
	"github.com/Joaco-gavernet/thought/internal/hookfile"
	"github.com/Joaco-gavernet/thought/internal/settings"
)

// Name is the agent name in commands: `thought hook claude`.
const Name = "claude"

// Events are every Claude Code hook event thought records. SessionStart and
// SessionEnd run synchronously: the session is starting or closing, and an
// async hook could be cut off on exit.
var Events = []hookfile.Event{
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

func (Agent) Name() string                        { return Name }
func (Agent) Events() []hookfile.Event            { return Events }
func (Agent) IsOurs(command string) bool          { return agent.IsThoughtCommand(command, Name) }
func (Agent) InstallNote() string                 { return "" }
func (Agent) Handler(exe string) hookfile.Handler { return hookfile.Handler{Command: Command(exe)} }

// Command is the hook command for the binary at exe.
func Command(exe string) string { return agent.Command(exe, Name) }

// configDir is $CLAUDE_CONFIG_DIR, or ~/.claude.
func configDir() (string, error) {
	if dir := os.Getenv("CLAUDE_CONFIG_DIR"); dir != "" {
		return dir, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".claude"), nil
}

// SettingsPath: <config dir>/settings.json for the user, .claude/settings.json
// in cwd for the project.
func (Agent) SettingsPath(scope agent.Scope, cwd string) (string, error) {
	switch scope {
	case agent.ScopeProject:
		return filepath.Join(cwd, ".claude", "settings.json"), nil
	case agent.ScopeUser, "":
		dir, err := configDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(dir, "settings.json"), nil
	}
	return "", agent.ScopeError(scope)
}

func (Agent) Detected() bool {
	if dir, err := configDir(); err == nil && agent.DirExists(dir) {
		return true
	}
	_, err := exec.LookPath("claude")
	return err == nil
}

// Configure turns on reasoning summaries when asked: Claude Code then writes
// them to the transcript (interactive sessions; `claude -p` needs
// --thinking-display summarized).
func (Agent) Configure(o *settings.Object, opts agent.InstallOptions) error {
	if opts.ThinkingSummaries {
		return o.SetValue("showThinkingSummaries", true)
	}
	return nil
}

// TranscriptEvents: after these, Claude Code has written new lines to the
// session transcript.
func (Agent) TranscriptEvents() map[string]bool {
	return map[string]bool{
		"UserPromptSubmit": true, "PostToolUse": true, "PostToolUseFailure": true,
		"Stop": true, "StopFailure": true, "SubagentStop": true, "PostCompact": true, "SessionEnd": true,
	}
}
