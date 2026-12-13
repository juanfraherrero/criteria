// Package hooks manages command hooks in ordered JSON settings.
package hooks

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/agent"
	"github.com/juanfraherrero/criteria/internal/settings"
)

// Event is one hook event and how Criteria listens to it.
type Event struct {
	Name    string
	Matcher string // empty matches all events of this type
	Async   bool   // run in the background, never slowing the session down
	Timeout int    // seconds
}

// BasicEvents are the events that both agents can report. Codex turn records
// depend on ordered delivery of the prompt, tool use, and answer.
func BasicEvents() []Event {
	return []Event{
		{Name: "SessionStart", Timeout: 15},
		{Name: "UserPromptSubmit", Timeout: 60},
		{Name: "PreToolUse", Timeout: 5},
		{Name: "PermissionRequest", Timeout: 5},
		{Name: "PostToolUse", Timeout: 5},
		{Name: "SubagentStart", Timeout: 5},
		{Name: "SubagentStop", Timeout: 30},
		{Name: "PreCompact", Timeout: 5},
		{Name: "PostCompact", Timeout: 30},
		{Name: "Stop", Timeout: 60},
		{Name: "SessionEnd", Timeout: 3},
	}
}

type Config struct {
	Name   string
	Events []Event
}

func (a Config) Command(exe string) string { return `"` + filepath.ToSlash(exe) + `" hook ` + a.Name }
func (a Config) IsCriteriaCommand(cmd string) bool {
	path, ok := strings.CutSuffix(strings.TrimSpace(cmd), " hook "+a.Name)
	if !ok {
		return false
	}
	path = strings.Trim(path, `"`)
	base := strings.ToLower(filepath.Base(filepath.FromSlash(path)))
	return base == "criteria" || base == "criteria.exe"
}
func (a Config) Install(path, exe string, opts agent.InstallOptions) error {
	return edit(path, func(o *settings.Object) error {
		if err := a.Merge(o, a.Command(exe)); err != nil {
			return err
		}
		if opts.ThinkingSummaries && a.Name == "claude" {
			return o.SetValue("showThinkingSummaries", true)
		}
		return nil
	})
}

func (a Config) Uninstall(path string) error {
	if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return edit(path, a.Unmerge)
}

func (a Config) Installed(path string) ([]string, error) {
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
	return a.InstalledEvents(o)
}

// --- the settings.json "hooks" object ------------------------------------

// group is one matcher group: {"matcher": "...", "hooks": [ {handler}, ... ]}.
type group struct {
	Matcher string           `json:"matcher,omitempty"`
	Hooks   []map[string]any `json:"hooks"`
}

// Merge removes Criteria's earlier hooks from o and adds one per Event running
// command. Every other key, event and hook stays as it was, in order.
func (a Config) Merge(o *settings.Object, command string) error {
	if err := a.Unmerge(o); err != nil {
		return err
	}
	hooks, err := hooksObject(o)
	if err != nil {
		return err
	}
	for _, ev := range a.Events {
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

// Unmerge removes every hook criteria installed, then any matcher group or
// event left empty by that, and "hooks" itself if nothing remains.
func (a Config) Unmerge(o *settings.Object) error {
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
				if json.Unmarshal(h, &c) == nil && a.IsCriteriaCommand(c.Command) {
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

// InstalledEvents lists the events that have a criteria hook in o.
func (a Config) InstalledEvents(o *settings.Object) ([]string, error) {
	raw, ok := o.Get("hooks")
	if !ok {
		return nil, nil
	}
	var hooks map[string][]group
	if err := json.Unmarshal(raw, &hooks); err != nil {
		return nil, fmt.Errorf("hooks: %w", err)
	}
	var out []string
	for _, ev := range a.Events {
		for _, g := range hooks[ev.Name] {
			found := false
			for _, h := range g.Hooks {
				if c, _ := h["command"].(string); a.IsCriteriaCommand(c) {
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
		return fmt.Errorf("%s is not valid JSON (%v); fix it first, criteria won't overwrite it", path, err)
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
		backup := path + ".criteria-backup-" + time.Now().UTC().Format("20060102T150405Z")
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
