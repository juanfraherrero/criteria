package claude

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/juanfraherrero/criteria/internal/agent"
	"github.com/juanfraherrero/criteria/internal/settings"
)

const userSettings = `{
  "model": "opus",
  "hooks": {
    "PostToolUse": [
      { "matcher": "Write|Edit", "hooks": [ { "type": "command", "command": "prettier --write" } ] }
    ],
    "Stop": [
      { "hooks": [ { "type": "command", "command": "say done" } ] }
    ]
  },
  "permissions": { "allow": ["Bash(npm *)"] }
}
`

func writeSettings(t *testing.T, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func read(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestInstallKeepsUserSettings(t *testing.T) {
	p := writeSettings(t, userSettings)
	a := Agent{}
	if err := a.Install(p, "/opt/criteria/bin/criteria", agent.InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	o, err := settings.Parse([]byte(read(t, p)))
	if err != nil {
		t.Fatal(err)
	}
	if got, want := o.Keys(), []string{"model", "hooks", "permissions"}; !reflect.DeepEqual(got, want) {
		t.Errorf("top-level keys %v, want %v (order kept)", got, want)
	}
	var hooks map[string][]struct {
		Matcher string
		Hooks   []map[string]any
	}
	raw, _ := o.Get("hooks")
	if err := json.Unmarshal(raw, &hooks); err != nil {
		t.Fatal(err)
	}
	if c := hooks["PostToolUse"][0].Hooks[0]["command"]; c != "prettier --write" {
		t.Errorf("user's PostToolUse hook first and unchanged, got %v", c)
	}
	if c := hooks["Stop"][0].Hooks[0]["command"]; c != "say done" {
		t.Errorf("user's Stop hook first and unchanged, got %v", c)
	}
	events, err := a.Installed(p)
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != len(Events) {
		t.Errorf("installed %d events, want %d: %v", len(events), len(Events), events)
	}
	for _, ev := range Events {
		gs := hooks[ev.Name]
		h := gs[len(gs)-1]
		if h.Matcher != ev.Matcher {
			t.Errorf("%s matcher %q, want %q", ev.Name, h.Matcher, ev.Matcher)
		}
		if got := h.Hooks[0]["async"] == true; got != ev.Async {
			t.Errorf("%s async %v, want %v", ev.Name, got, ev.Async)
		}
		if h.Hooks[0]["command"] != `"/opt/criteria/bin/criteria" hook claude` {
			t.Errorf("%s command %v", ev.Name, h.Hooks[0]["command"])
		}
	}
	backups, _ := filepath.Glob(p + ".criteria-backup-*")
	if len(backups) != 1 || read(t, backups[0]) != userSettings {
		t.Errorf("want one backup with the original content, got %v", backups)
	}
}

func TestInstallTwiceIsInstallOnce(t *testing.T) {
	p := writeSettings(t, userSettings)
	a := Agent{}
	if err := a.Install(p, "/a/criteria", agent.InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	once := read(t, p)
	if err := a.Install(p, "/a/criteria", agent.InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	if twice := read(t, p); twice != once {
		t.Errorf("second install changed the file:\n%s\nvs\n%s", once, twice)
	}
	// A new binary path replaces the old hooks instead of adding more.
	if err := a.Install(p, "/b/criteria", agent.InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	got := read(t, p)
	if strings.Contains(got, "/a/criteria") || strings.Count(got, "/b/criteria") != len(Events) {
		t.Errorf("moving the binary should leave exactly one hook per event:\n%s", got)
	}
}

func TestUninstallRemovesOnlyCriteria(t *testing.T) {
	p := writeSettings(t, userSettings)
	a := Agent{}
	if err := a.Install(p, "/opt/criteria", agent.InstallOptions{ThinkingSummaries: true}); err != nil {
		t.Fatal(err)
	}
	if err := a.Uninstall(p); err != nil {
		t.Fatal(err)
	}
	var got, want map[string]any
	if err := json.Unmarshal([]byte(read(t, p)), &got); err != nil {
		t.Fatal(err)
	}
	json.Unmarshal([]byte(userSettings), &want)
	delete(got, "showThinkingSummaries") // a setting the user may keep; not a hook
	if !reflect.DeepEqual(got, want) {
		t.Errorf("after uninstall\n got %v\nwant %v", got, want)
	}
}

func TestInstallNewFileAndUninstallEmpties(t *testing.T) {
	p := filepath.Join(t.TempDir(), ".claude", "settings.json")
	a := Agent{}
	if err := a.Install(p, "/opt/criteria", agent.InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	if ev, _ := a.Installed(p); len(ev) != len(Events) {
		t.Fatalf("installed %v", ev)
	}
	if err := a.Uninstall(p); err != nil {
		t.Fatal(err)
	}
	if got := strings.TrimSpace(read(t, p)); got != "{}" {
		t.Errorf("uninstall from a file criteria created should leave {}, got %s", got)
	}
}

func TestRefusesInvalidJSON(t *testing.T) {
	p := writeSettings(t, `{ "model": "opus", }`)
	if err := (Agent{}).Install(p, "/opt/criteria", agent.InstallOptions{}); err == nil {
		t.Fatal("want an error for invalid JSON")
	}
	if read(t, p) != `{ "model": "opus", }` {
		t.Error("an invalid file must be left as it was")
	}
}

func TestCommand(t *testing.T) {
	for exe, want := range map[string]string{
		"/usr/local/bin/criteria":               `"/usr/local/bin/criteria" hook claude`,
		"/Users/a b/bin/criteria":               `"/Users/a b/bin/criteria" hook claude`,
		`C:\Users\x\AppData\Local\criteria.exe`: `"C:/Users/x/AppData/Local/criteria.exe" hook claude`,
	} {
		got := config.Command(exe)
		if filepath.Separator == '/' && strings.Contains(exe, `\`) {
			// ToSlash only converts the host OS separator.
			continue
		}
		if got != want {
			t.Errorf("Command(%q) = %q, want %q", exe, got, want)
		}
		if !config.IsCriteriaCommand(got) {
			t.Errorf("IsCriteriaCommand(%q) = false", got)
		}
	}
	for _, c := range []string{"prettier --write", "node hook claude", "/x/criteria hook codex"} {
		if config.IsCriteriaCommand(c) {
			t.Errorf("IsCriteriaCommand(%q) = true", c)
		}
	}
}

func TestOnlyTheSessionEdgesThePromptAndPostToolUseAreSync(t *testing.T) {
	for _, ev := range Events {
		wantSync := ev.Name == "SessionStart" || ev.Name == "SessionEnd" || ev.Name == "UserPromptSubmit" || ev.Name == "PostToolUse"
		if ev.Async == wantSync {
			t.Errorf("%s async %v; only SessionStart, SessionEnd, UserPromptSubmit and PostToolUse (live notes) are sync", ev.Name, ev.Async)
		}
	}
}
