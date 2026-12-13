// Package hookfile edits the hooks section that Claude Code (settings.json)
// and Codex (hooks.json) share:
//
//	{"hooks": {"<Event>": [ {"matcher": "...", "hooks": [ {handler}, ... ]} ]}}
//
// thought's handlers are recognised by their command, so every other hook,
// key and the file's key order are left as they were.
package hookfile

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"time"

	"github.com/Joaco-gavernet/thought/internal/settings"
)

// Event is one hook event and how thought listens to it.
type Event struct {
	Name    string
	Matcher string // "*" for tool events; "" for events without a matcher
	Async   bool   // run in the background, never slowing the session down
	Timeout int    // seconds
}

// Handler is the handler thought adds to every event, minus per-event fields.
type Handler struct {
	Command string
	// Extra fields for the handler, e.g. Codex's commandWindows.
	Extra map[string]any
}

// IsOurs reports whether a handler's command is one thought installed.
type IsOurs func(command string) bool

// Merge removes thought's earlier handlers and adds one per event.
func Merge(o *settings.Object, events []Event, h Handler, ours IsOurs) error {
	if err := Unmerge(o, ours); err != nil {
		return err
	}
	hooks, err := hooksObject(o)
	if err != nil {
		return err
	}
	for _, ev := range events {
		var groups []json.RawMessage
		if raw, ok := hooks.Get(ev.Name); ok {
			if err := json.Unmarshal(raw, &groups); err != nil {
				return fmt.Errorf("hooks.%s is not a list: %w", ev.Name, err)
			}
		}
		// Ordered like the agents' docs: type, command, timeout, async, extras.
		handler := settings.New()
		handler.SetValue("type", "command")
		handler.SetValue("command", h.Command)
		for _, k := range sortedKeys(h.Extra) {
			handler.SetValue(k, h.Extra[k])
		}
		handler.SetValue("timeout", ev.Timeout)
		if ev.Async {
			handler.SetValue("async", true)
		}
		group := settings.New()
		if ev.Matcher != "" {
			group.SetValue("matcher", ev.Matcher)
		}
		if err := group.SetValue("hooks", []any{handler}); err != nil {
			return err
		}
		g, err := group.MarshalJSON()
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

// Unmerge removes every handler thought installed, then any matcher group or
// event left empty by that, and "hooks" itself if nothing remains.
func Unmerge(o *settings.Object, ours IsOurs) error {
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
				if json.Unmarshal(h, &c) == nil && ours(c.Command) {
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

// Installed lists, in the order of events, those that have a thought handler.
func Installed(o *settings.Object, events []Event, ours IsOurs) ([]string, error) {
	raw, ok := o.Get("hooks")
	if !ok {
		return nil, nil
	}
	var hooks map[string][]struct {
		Hooks []struct {
			Command string `json:"command"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal(raw, &hooks); err != nil {
		return nil, fmt.Errorf("hooks: %w", err)
	}
	var out []string
	for _, ev := range events {
	groups:
		for _, g := range hooks[ev.Name] {
			for _, h := range g.Hooks {
				if ours(h.Command) {
					out = append(out, ev.Name)
					break groups
				}
			}
		}
	}
	return out, nil
}

// InstalledIn reads the file at path (missing is nothing installed).
func InstalledIn(path string, events []Event, ours IsOurs) ([]string, error) {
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
	return Installed(o, events, ours)
}

func sortedKeys(m map[string]any) []string {
	var k []string
	for x := range m {
		k = append(k, x)
	}
	sort.Strings(k)
	return k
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

// Edit reads the file at path (missing is empty), applies fn and, if that
// changed anything, backs the old file up (path.thought-backup-<time>) and
// writes the new one atomically with the same permissions.
func Edit(path string, fn func(*settings.Object) error) error {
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
		backup := path + ".thought-backup-" + time.Now().UTC().Format("20060102T150405.000Z")
		if err := os.WriteFile(backup, data, mode); err != nil {
			return fmt.Errorf("backing up %s: %w", path, err)
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".thought-*.json")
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
