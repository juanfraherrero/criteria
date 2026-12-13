// Package agent is what Criteria needs from each coding agent it records:
// where its settings live, how to add and remove Criteria's hooks there, and
// after which events its transcript has something new to read.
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

// Agent is one coding agent Criteria can record.
type Agent interface {
	// Name is how the CLI and hook commands call it: "claude".
	Name() string
	// SettingsPath is the file Install writes for scope, relative to cwd for
	// ScopeProject.
	SettingsPath(scope Scope, cwd string) (string, error)
	// Install adds (or refreshes) Criteria's hooks in the settings file at
	// path, so the agent runs `<exe> hook <Name()>` on every event.
	Install(path, exe string, opts InstallOptions) error
	// Uninstall removes Criteria's hooks from the settings file, and nothing else.
	Uninstall(path string) error
	// Installed lists the events Criteria has a hook for in the settings file.
	Installed(path string) ([]string, error)
	// TranscriptEvents are the events after which the transcript may have new
	// lines worth reading.
	TranscriptEvents() map[string]bool
}

// InstallOptions are the agent-specific extras of `criteria install`.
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
