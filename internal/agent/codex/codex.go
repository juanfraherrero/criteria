// Package codex installs thought's hooks in Codex's hooks.json.
//
// From the Codex hooks docs (learn.chatgpt.com/docs/hooks):
//   - User hooks live in $CODEX_HOME/hooks.json (default ~/.codex/hooks.json),
//     project hooks in .codex/hooks.json (loaded only for trusted projects).
//     Same shape as Claude Code's: event -> matcher groups -> handlers.
//   - Codex skips new or changed hooks until the user trusts them in /hooks.
//     The trust store isn't documented, so thought can't pre-trust: install
//     says so. `codex exec --dangerously-bypass-hook-trust` runs them for one
//     invocation (the e2e tests use it).
//   - Stdin carries session_id, transcript_path, cwd and hook_event_name like
//     Claude Code (plus model, turn_id); subagent hooks use the parent session
//     id and SubagentStop adds agent_transcript_path.
//   - SessionStart and UserPromptSubmit add plain stdout to the model's
//     context, and Stop rejects plain stdout: the hook must print nothing.
//   - SessionEnd always runs synchronously, 1 s by default and 3 s at most,
//     so the transcript is read on Stop instead.
//   - Up to eight background (async) hooks run at once per session.
package codex

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	"github.com/Joaco-gavernet/thought/internal/agent"
	"github.com/Joaco-gavernet/thought/internal/hookfile"
	"github.com/Joaco-gavernet/thought/internal/settings"
)

// Name is the agent name in commands: `thought hook codex`.
const Name = "codex"

// Events are the Codex hook events thought records. Matchers are ignored for
// UserPromptSubmit and Stop, and unsupported for PostModelRequest, so only
// tool events get "*". PreModelRequest is left out: it fires on every model
// call and says nothing PostModelRequest (with token usage) doesn't.
var Events = []hookfile.Event{
	{Name: "SessionStart", Timeout: 15},
	{Name: "UserPromptSubmit", Async: true, Timeout: 30},
	{Name: "PreToolUse", Matcher: "*", Async: true, Timeout: 30},
	{Name: "PermissionRequest", Matcher: "*", Async: true, Timeout: 30},
	{Name: "PostToolUse", Matcher: "*", Async: true, Timeout: 30},
	{Name: "PostModelRequest", Async: true, Timeout: 30},
	{Name: "PreCompact", Async: true, Timeout: 30},
	{Name: "PostCompact", Async: true, Timeout: 30},
	{Name: "SubagentStart", Async: true, Timeout: 30},
	{Name: "SubagentStop", Async: true, Timeout: 30},
	{Name: "Stop", Async: true, Timeout: 30},
	{Name: "Interrupt", Async: true, Timeout: 3},
	{Name: "SessionEnd", Timeout: 3},
}

// Agent is Codex.
type Agent struct{}

var _ agent.Agent = Agent{}

func (Agent) Name() string                                           { return Name }
func (Agent) Events() []hookfile.Event                               { return Events }
func (Agent) IsOurs(command string) bool                             { return agent.IsThoughtCommand(command, Name) }
func (Agent) Configure(*settings.Object, agent.InstallOptions) error { return nil }

// Handler: the shell Codex runs commands with isn't documented, so on Windows
// thought also sets commandWindows with the native path.
func (Agent) Handler(exe string) hookfile.Handler {
	h := hookfile.Handler{Command: agent.Command(exe, Name)}
	if runtime.GOOS == "windows" {
		h.Extra = map[string]any{"commandWindows": `"` + exe + `"` + agent.CommandSuffix(Name)}
	}
	return h
}

func (Agent) InstallNote() string {
	return "Codex runs new or changed hooks only after you trust them: open Codex and approve thought's hooks in /hooks."
}

// home is $CODEX_HOME, or ~/.codex.
func home() (string, error) {
	if dir := os.Getenv("CODEX_HOME"); dir != "" {
		return dir, nil
	}
	h, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(h, ".codex"), nil
}

// SettingsPath: <codex home>/hooks.json for the user, .codex/hooks.json in cwd
// for the project.
func (Agent) SettingsPath(scope agent.Scope, cwd string) (string, error) {
	switch scope {
	case agent.ScopeProject:
		return filepath.Join(cwd, ".codex", "hooks.json"), nil
	case agent.ScopeUser, "":
		dir, err := home()
		if err != nil {
			return "", err
		}
		return filepath.Join(dir, "hooks.json"), nil
	}
	return "", agent.ScopeError(scope)
}

func (Agent) Detected() bool {
	if dir, err := home(); err == nil && agent.DirExists(dir) {
		return true
	}
	_, err := exec.LookPath("codex")
	return err == nil
}

// TranscriptEvents: SessionEnd is left out (3 s at most); Stop already read
// the last turn.
func (Agent) TranscriptEvents() map[string]bool {
	return map[string]bool{
		"UserPromptSubmit": true, "PostToolUse": true, "PostCompact": true,
		"SubagentStop": true, "Stop": true,
	}
}
