package codex

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/Joaco-gavernet/thought/internal/agent"
)

const userHooks = `{
  "description": "team hooks",
  "hooks": {
    "PreToolUse": [
      { "matcher": "^Bash$", "hooks": [ { "type": "command", "command": "python3 policy.py", "timeout": 30 } ] }
    ]
  }
}
`

func TestInstallCodexHooks(t *testing.T) {
	p := filepath.Join(t.TempDir(), "hooks.json")
	os.WriteFile(p, []byte(userHooks), 0o600)
	a := Agent{}
	if err := agent.Install(a, p, "/opt/thought", agent.InstallOptions{ThinkingSummaries: true}); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(p)
	var f struct {
		Description string `json:"description"`
		Hooks       map[string][]struct {
			Matcher string           `json:"matcher"`
			Hooks   []map[string]any `json:"hooks"`
		} `json:"hooks"`
		ShowThinkingSummaries *bool `json:"showThinkingSummaries"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	if f.Description != "team hooks" || f.Hooks["PreToolUse"][0].Hooks[0]["command"] != "python3 policy.py" {
		t.Errorf("user's hooks file changed: %s", b)
	}
	if f.ShowThinkingSummaries != nil {
		t.Error("showThinkingSummaries is a Claude Code setting; it must not go into Codex's hooks.json")
	}
	for _, ev := range Events {
		gs := f.Hooks[ev.Name]
		if len(gs) == 0 {
			t.Errorf("%s: no hook", ev.Name)
			continue
		}
		h := gs[len(gs)-1].Hooks[0]
		if h["command"] != `"/opt/thought" hook codex` {
			t.Errorf("%s command %v", ev.Name, h["command"])
		}
		if ev.Name == "SessionEnd" && (h["timeout"].(float64) > 3 || h["async"] == true) {
			t.Errorf("SessionEnd must be sync with timeout <= 3 s, got %v", h)
		}
	}
	if err := agent.Uninstall(a, p); err != nil {
		t.Fatal(err)
	}
	var got, want map[string]any
	b, _ = os.ReadFile(p)
	json.Unmarshal(b, &got)
	json.Unmarshal([]byte(userHooks), &want)
	if !jsonEqual(got, want) {
		t.Errorf("after uninstall %s", b)
	}
}

func TestClaudeAndCodexHooksDontMix(t *testing.T) {
	if !(Agent{}).IsOurs(`"/x/thought" hook codex`) || (Agent{}).IsOurs(`"/x/thought" hook claude`) {
		t.Error("codex must recognise only its own commands")
	}
}

func jsonEqual(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}
