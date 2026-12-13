// Package agent is what thought needs from each coding agent it records:
// where its settings live, how to add and remove thought's hooks there, and
// after which events its transcript has something new to read.
//
// Only Claude Code is implemented (package claude). Adding another agent is a
// new package that implements Agent plus one line in Register's callers
// (cmd/thought/main.go).
//
// Codex (next PR) — what its package will need, from the Codex hooks docs:
//   - Settings: user hooks in $CODEX_HOME/hooks.json (default ~/.codex/hooks.json),
//     project hooks in .codex/hooks.json, or inline [[hooks.<Event>]] tables in
//     config.toml. Same shape as Claude's: event -> matcher group -> handlers
//     with type "command", "command", "timeout", "async", "statusMessage".
//     Prefer hooks.json, so this package's JSON merge (internal/settings) works
//     as is: SettingsPath returns that file and Install/Uninstall reuse
//     claude.Merge/Unmerge with Codex's event list.
//   - Events: SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest,
//     PostToolUse, PreCompact, PostCompact, SubagentStart, SubagentStop, Stop,
//     Interrupt, PreModelRequest, PostModelRequest, SessionEnd.
//   - Stdin: session_id, transcript_path, cwd, hook_event_name (as Claude), plus
//     model and turn_id: event.FromHook already reads the shared fields.
//   - SessionEnd runs synchronously with at most 3 seconds, so TranscriptEvents
//     should read the transcript on Stop / SubagentStop instead.
//   - Codex skips new or changed hooks until the user trusts them in /hooks:
//     `thought install --agent codex` must say so.
//   - The transcript (rollout JSONL under ~/.codex/sessions/...) has another
//     line format ({timestamp, type, payload}). thought stores lines raw, so
//     only the backend that parses them needs to know.
package agent

import (
	"fmt"
	"sort"
)

// Scope says which settings file to change.
type Scope string

const (
	ScopeUser    Scope = "user"    // the user's own settings: every project
	ScopeProject Scope = "project" // the current project's settings
)

// Agent is one coding agent thought can record.
type Agent interface {
	// Name is how the CLI and hook commands call it: "claude".
	Name() string
	// SettingsPath is the file Install writes for scope, relative to cwd for
	// ScopeProject.
	SettingsPath(scope Scope, cwd string) (string, error)
	// Install adds (or refreshes) thought's hooks in the settings file at
	// path, so the agent runs `<exe> hook <Name()>` on every event.
	Install(path, exe string, opts InstallOptions) error
	// Uninstall removes thought's hooks from the settings file, and nothing else.
	Uninstall(path string) error
	// Installed lists the events thought has a hook for in the settings file.
	Installed(path string) ([]string, error)
	// TranscriptEvents are the events after which the transcript may have new
	// lines worth reading.
	TranscriptEvents() map[string]bool
}

// InstallOptions are the agent-specific extras of `thought install`.
type InstallOptions struct {
	// ThinkingSummaries asks the agent to write reasoning summaries to its
	// transcript (Claude Code: showThinkingSummaries).
	ThinkingSummaries bool
}

var registry = map[string]Agent{}

// Register makes an agent available by name.
func Register(a Agent) { registry[a.Name()] = a }

// Get returns a registered agent.
func Get(name string) (Agent, error) {
	if a, ok := registry[name]; ok {
		return a, nil
	}
	return nil, fmt.Errorf("unknown agent %q (supported: %v)", name, Names())
}

// Names lists the registered agents, sorted.
func Names() []string {
	var n []string
	for k := range registry {
		n = append(n, k)
	}
	sort.Strings(n)
	return n
}
