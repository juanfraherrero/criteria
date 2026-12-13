// Package agent is what thought needs from each coding agent it records:
// where its hooks file lives, how to add and remove thought's hooks there,
// whether it is installed on this machine, and after which events its
// transcript has something new to read.
//
// Implemented: Claude Code (package claude) and Codex (package codex). Adding
// another agent is a new package implementing Agent, registered in
// cmd/thought/main.go.
package agent

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/Joaco-gavernet/thought/internal/hookfile"
	"github.com/Joaco-gavernet/thought/internal/settings"
)

// Scope says which hooks file to change.
type Scope string

const (
	ScopeUser    Scope = "user"    // the user's own config: every project
	ScopeProject Scope = "project" // the current project's config
)

// Agent is one coding agent thought can record.
type Agent interface {
	// Name is how the CLI and hook commands call it: "claude", "codex".
	Name() string
	// SettingsPath is the file holding hooks for scope (relative to cwd for
	// ScopeProject).
	SettingsPath(scope Scope, cwd string) (string, error)
	// Detected reports whether the agent seems installed for this user (its
	// config directory exists, or its command is on PATH).
	Detected() bool
	// Events are the hook events thought registers.
	Events() []hookfile.Event
	// Handler is the handler thought adds for the binary at exe.
	Handler(exe string) hookfile.Handler
	// IsOurs recognises thought's handlers in the hooks file.
	IsOurs(command string) bool
	// Configure applies agent-specific settings on install (e.g. Claude's
	// showThinkingSummaries). It runs on the same file as the hooks.
	Configure(o *settings.Object, opts InstallOptions) error
	// InstallNote is printed after installing, for steps thought can't do
	// itself ("" for none).
	InstallNote() string
	// TranscriptEvents are the events after which the transcript may have
	// new lines worth reading.
	TranscriptEvents() map[string]bool
}

// InstallOptions are the agent-specific extras of `thought install`.
type InstallOptions struct {
	// ThinkingSummaries asks the agent to write reasoning summaries to its
	// transcript (Claude Code: showThinkingSummaries).
	ThinkingSummaries bool
}

// Install adds (or refreshes) thought's hooks for a in the file at path.
func Install(a Agent, path, exe string, opts InstallOptions) error {
	return hookfile.Edit(path, func(o *settings.Object) error {
		if err := hookfile.Merge(o, a.Events(), a.Handler(exe), a.IsOurs); err != nil {
			return err
		}
		return a.Configure(o, opts)
	})
}

// Uninstall removes thought's hooks for a from the file at path, and nothing else.
func Uninstall(a Agent, path string) error {
	if _, err := os.Stat(path); err != nil {
		return nil
	}
	return hookfile.Edit(path, func(o *settings.Object) error { return hookfile.Unmerge(o, a.IsOurs) })
}

// Installed lists the events with a thought hook in the file at path.
func Installed(a Agent, path string) ([]string, error) {
	return hookfile.InstalledIn(path, a.Events(), a.IsOurs)
}

// CommandSuffix ends every command thought installs for the agent named name.
func CommandSuffix(name string) string { return " hook " + name }

// IsThoughtCommand reports whether command is `<…thought…> hook <name>`.
func IsThoughtCommand(command, name string) bool {
	c := strings.TrimSpace(command)
	return strings.HasSuffix(c, CommandSuffix(name)) && strings.Contains(strings.ToLower(c), "thought")
}

// Command is the hook command for the binary at exe: absolute, quoted and
// with forward slashes, so it runs without PATH in a POSIX shell on every OS
// (Claude Code uses Git Bash on Windows).
func Command(exe, name string) string {
	return `"` + filepath.ToSlash(exe) + `"` + CommandSuffix(name)
}

// ScopeError is the error for a scope that isn't user or project.
func ScopeError(s Scope) error { return fmt.Errorf("unknown scope %q (user or project)", s) }

// DirExists reports whether path is a directory.
func DirExists(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.IsDir()
}

var registry = map[string]Agent{}

// Register makes an agent available by name.
func Register(a Agent) { registry[a.Name()] = a }

// Get returns a registered agent.
func Get(name string) (Agent, error) {
	if a, ok := registry[name]; ok {
		return a, nil
	}
	return nil, fmt.Errorf("unknown agent %q (supported: %s)", name, strings.Join(Names(), ", "))
}

// All returns every registered agent, sorted by name.
func All() []Agent {
	var out []Agent
	for _, n := range Names() {
		out = append(out, registry[n])
	}
	return out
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
