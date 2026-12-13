// Package claude installs thought's hooks in Claude Code's settings.json.
package claude

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/Joaco-gavernet/thought/internal/agent"
	"github.com/Joaco-gavernet/thought/internal/settings"
)

// Name is the agent name in commands: `thought hook claude`.
const Name = "claude"

// hookSuffix ends every command thought installs. Uninstall and refreshes
// recognise thought's hooks by it, so other hooks are never touched.
const hookSuffix = " hook " + Name

// Event is one Claude Code hook event and how thought listens to it.
type Event struct {
	Name    string
	Matcher string // "*" for tool events; "" for events without a matcher
	Async   bool   // run in the background, never slowing the session down
	Timeout int    // seconds
}

// Events are every hook event thought records. SessionStart and SessionEnd run
// synchronously: the session is starting or closing, and an async hook could
// be cut off on exit.
var Events = []Event{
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

// Command is the hook command for the thought binary at exe. The path is
// absolute and quoted, with forward slashes, so it works without PATH and in
// the shell Claude Code runs hooks with on every OS (Git Bash on Windows).
func Command(exe string) string {
	return `"` + filepath.ToSlash(exe) + `"` + hookSuffix
}

// IsThoughtCommand reports whether a hook command is one thought installed.
func IsThoughtCommand(cmd string) bool {
	return strings.HasSuffix(strings.TrimSpace(cmd), hookSuffix) && strings.Contains(strings.ToLower(cmd), "thought")
}

func (a Agent) Install(path, exe string, opts agent.InstallOptions) error {
	return edit(path, func(o *settings.Object) error {
		if err := Merge(o, Command(exe)); err != nil {
			return err
		}
		if opts.ThinkingSummaries {
			return o.SetValue("showThinkingSummaries", true)
		}
		return nil
	})
}

func (a Agent) Uninstall(path string) error {
	if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return edit(path, Unmerge)
}

func (a Agent) Installed(path string) ([]string, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	o, err := settings.Parse(data)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return InstalledEvents(o)
}

// --- the settings.json "hooks" object ------------------------------------

// group is one matcher group: {"matcher": "...", "hooks": [ {handler}, ... ]}.
type group struct {
	Matcher string           `json:"matcher,omitempty"`
	Hooks   []map[string]any `json:"hooks"`
}

// Merge removes thought's earlier hooks from o and adds one per Event running
// command. Every other key, event and hook stays as it was, in order.
func Merge(o *settings.Object, command string) error {
	if err := Unmerge(o); err != nil {
		return err
	}
	hooks, err := hooksObject(o)
	if err != nil {
		return err
	}
	for _, ev := range Events {
		var groups []json.RawMessage
		if raw, ok := hooks.Get(ev.Name); ok {
			if err := json.Unmarshal(raw, &groups); err != nil {
				return fmt.Errorf("hooks.%s is not a list: %w", ev.Name, err)
			}
		}
		h := map[string]any{"type": "command", "command": command, "timeout": ev.Timeout}
		if ev.Async {
			h["async"] = true
		}
		g, err := json.Marshal(group{Matcher: ev.Matcher, Hooks: []map[string]any{h}})
		if err != nil {
			return err
		}
		groups = append(groups, g)
		if err := hooks.SetValue(ev.Name, groups); err != nil {
			return err
		}
	}
	return o.SetValue("hooks", hooks)
}

// Unmerge removes every hook thought installed, then any matcher group or
// event left empty by that, and "hooks" itself if nothing remains.
func Unmerge(o *settings.Object) error {
	raw, ok := o.Get("hooks")
	if !ok {
		return nil
	}
	hooks, err := settings.Parse(raw)
	if err != nil {
		return fmt.Errorf("hooks: %w", err)
	}
	for _, name := range hooks.Keys() {
		v, _ := hooks.Get(name)
		var groups []json.RawMessage
		if err := json.Unmarshal(v, &groups); err != nil {
			continue // not a list: not ours to fix
		}
		kept := groups[:0]
		changed := false
		for _, gr := range groups {
			g, err := settings.Parse(gr)
			if err != nil {
				kept = append(kept, gr)
				continue
			}
			hraw, ok := g.Get("hooks")
			var handlers []json.RawMessage
			if !ok || json.Unmarshal(hraw, &handlers) != nil {
				kept = append(kept, gr)
				continue
			}
			left := handlers[:0]
			for _, h := range handlers {
				var c struct {
					Command string `json:"command"`
				}
				if json.Unmarshal(h, &c) == nil && IsThoughtCommand(c.Command) {
					changed = true
					continue
				}
				left = append(left, h)
			}
			if len(left) == 0 {
				continue
			}
			if err := g.SetValue("hooks", left); err != nil {
				return err
			}
			b, err := g.MarshalJSON()
			if err != nil {
				return err
			}
			kept = append(kept, b)
		}
		if !changed {
			continue
		}
		if len(kept) == 0 {
			hooks.Delete(name)
		} else if err := hooks.SetValue(name, kept); err != nil {
			return err
		}
	}
	if hooks.Len() == 0 {
		o.Delete("hooks")
		return nil
	}
	return o.SetValue("hooks", hooks)
}

// InstalledEvents lists the events that have a thought hook in o.
func InstalledEvents(o *settings.Object) ([]string, error) {
	raw, ok := o.Get("hooks")
	if !ok {
		return nil, nil
	}
	var hooks map[string][]group
	if err := json.Unmarshal(raw, &hooks); err != nil {
		return nil, fmt.Errorf("hooks: %w", err)
	}
	var out []string
	for _, ev := range Events {
		for _, g := range hooks[ev.Name] {
			found := false
			for _, h := range g.Hooks {
				if c, _ := h["command"].(string); IsThoughtCommand(c) {
					found = true
				}
			}
			if found {
				out = append(out, ev.Name)
				break
			}
		}
	}
	return out, nil
}

func hooksObject(o *settings.Object) (*settings.Object, error) {
	raw, ok := o.Get("hooks")
	if !ok {
		return settings.New(), nil
	}
	h, err := settings.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("hooks: %w", err)
	}
	return h, nil
}

// edit reads the settings file (missing is empty), backs it up, applies fn and
// writes it back atomically with the same permissions.
func edit(path string, fn func(*settings.Object) error) error {
	data, err := os.ReadFile(path)
	exists := err == nil
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	o, err := settings.Parse(data)
	if err != nil {
		return fmt.Errorf("%s is not valid JSON (%v); fix it first, thought won't overwrite it", path, err)
	}
	if err := fn(o); err != nil {
		return err
	}
	out, err := o.Pretty()
	if err != nil {
		return err
	}
	if exists && string(out) == string(data) {
		return nil
	}
	mode := fs.FileMode(0o644)
	if exists {
		if st, err := os.Stat(path); err == nil {
			mode = st.Mode().Perm()
		}
		backup := path + ".thought-backup-" + time.Now().UTC().Format("20060102T150405Z")
		if err := os.WriteFile(backup, data, mode); err != nil {
			return fmt.Errorf("backing up %s: %w", path, err)
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".settings-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(out); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp.Name(), mode); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}
