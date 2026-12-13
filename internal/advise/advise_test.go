package advise

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

const token = "0123456789abcdef0123456789abcdef"

func server(t *testing.T, h http.HandlerFunc) config.Config {
	t.Helper()
	s := httptest.NewServer(h)
	t.Cleanup(s.Close)
	return config.Config{Server: s.URL, Token: token}
}

func TestAskSendsThePromptAndReturnsTheContext(t *testing.T) {
	var got Request
	cfg := server(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/advise" || r.Header.Get("Authorization") != "Bearer "+token {
			t.Errorf("%s %s auth %q", r.Method, r.URL.Path, r.Header.Get("Authorization"))
		}
		json.NewDecoder(r.Body).Decode(&got)
		w.Write([]byte(`{"additionalContext":"  [criteria] tests: make test-unit  "}`))
	})
	text, err := Ask(context.Background(), nil, cfg, Request{InstallationID: "i", Agent: "claude", SessionID: "s", Repo: "o/r", Branch: "b", Prompt: "add a button"})
	if err != nil || text != "[criteria] tests: make test-unit" {
		t.Fatalf("got %q, %v", text, err)
	}
	if got.Prompt != "add a button" || got.Repo != "o/r" || got.Branch != "b" || got.SessionID != "s" {
		t.Fatalf("server got %+v", got)
	}
}

func TestAskWithoutAdviceIsNotAnError(t *testing.T) {
	for _, status := range []int{http.StatusNotFound, http.StatusNoContent} {
		cfg := server(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(status) })
		if text, err := Ask(context.Background(), nil, cfg, Request{Prompt: "x"}); text != "" || err != nil {
			t.Errorf("%d: got %q, %v; want no advice and no error", status, text, err)
		}
	}
	cfg := server(t, func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(`{"additionalContext":""}`)) })
	if text, err := Ask(context.Background(), nil, cfg, Request{Prompt: "x"}); text != "" || err != nil {
		t.Errorf("empty advice: got %q, %v", text, err)
	}
}

func TestAskFailsOnServerErrorsAndGarbage(t *testing.T) {
	for name, h := range map[string]http.HandlerFunc{
		"500":      func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(500) },
		"not json": func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("<html>")) },
	} {
		if text, err := Ask(context.Background(), nil, server(t, h), Request{Prompt: "x"}); text != "" || err == nil {
			t.Errorf("%s: got %q, %v; want an error and no advice", name, text, err)
		}
	}
	if _, err := Ask(context.Background(), nil, config.Config{Server: "http://127.0.0.1:1", Token: token}, Request{Prompt: "x"}); err == nil {
		t.Error("unreachable server: want an error")
	}
}

func TestAskGivesUpAfterTheTimeout(t *testing.T) {
	release := make(chan struct{})
	cfg := server(t, func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
		case <-r.Context().Done():
		}
	})
	defer close(release)
	start := time.Now()
	text, err := Ask(context.Background(), nil, cfg, Request{Prompt: "x"})
	if took := time.Since(start); text != "" || err == nil || took > Timeout+time.Second {
		t.Fatalf("got %q, %v after %v; want an error within %v", text, err, took, Timeout)
	}
}

func TestAskCapsTheContext(t *testing.T) {
	long := strings.Repeat("ñ", MaxContext)
	cfg := server(t, func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]string{"additionalContext": long})
	})
	text, _ := Ask(context.Background(), nil, cfg, Request{Prompt: "x"})
	if len(text) > MaxContext || !strings.HasPrefix(long, text) || text == "" {
		t.Fatalf("got %d bytes; want a prefix of at most %d, cut on a character", len(text), MaxContext)
	}
}

func TestClaudeOutput(t *testing.T) {
	var out struct {
		HookSpecificOutput struct {
			HookEventName     string `json:"hookEventName"`
			AdditionalContext string `json:"additionalContext"`
		} `json:"hookSpecificOutput"`
	}
	if err := json.Unmarshal(ClaudeOutput(`say "hi"`), &out); err != nil {
		t.Fatal(err)
	}
	if out.HookSpecificOutput.HookEventName != "UserPromptSubmit" || out.HookSpecificOutput.AdditionalContext != `say "hi"` {
		t.Fatalf("got %+v", out)
	}
}

func TestCodexOutput(t *testing.T) {
	var out struct {
		HookSpecificOutput struct {
			HookEventName     string `json:"hookEventName"`
			AdditionalContext string `json:"additionalContext"`
		} `json:"hookSpecificOutput"`
	}
	if err := json.Unmarshal(CodexOutput(`say "hi"`), &out); err != nil {
		t.Fatal(err)
	}
	if out.HookSpecificOutput.HookEventName != "UserPromptSubmit" || out.HookSpecificOutput.AdditionalContext != `say "hi"` {
		t.Fatalf("got %+v", out)
	}
}

func TestEnabledAndWorth(t *testing.T) {
	t.Setenv("CRITERIA_ADVISE", "")
	if !Enabled() {
		t.Error("on by default")
	}
	t.Setenv("CRITERIA_ADVISE", "0")
	if Enabled() {
		t.Error("CRITERIA_ADVISE=0 turns it off")
	}
	if !Worth("add a button") || Worth("  ") || Worth("<task-notification>done</task-notification>") {
		t.Error("only the developer's prompts are worth advice")
	}
}

func TestModeDefaultsToAskAndSendsTheMode(t *testing.T) {
	for env, want := range map[string]string{"": "ask", "ask": "ask", "assume": "assume", " assume ": "assume", "bogus": "ask"} {
		t.Setenv("CRITERIA_ADVISE_MODE", env)
		if got := Mode(); got != want {
			t.Errorf("CRITERIA_ADVISE_MODE=%q: got %q, want %q", env, got, want)
		}
	}
	var got Request
	cfg := server(t, func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&got)
		w.WriteHeader(http.StatusNoContent)
	})
	if _, err := Ask(context.Background(), nil, cfg, Request{Prompt: "x", Mode: "assume"}); err != nil || got.Mode != "assume" {
		t.Fatalf("server got mode %q, %v", got.Mode, err)
	}
}

func TestTimeoutLeavesRoomForTheLiveLLMCall(t *testing.T) {
	if Timeout != 5*time.Second {
		t.Fatalf("Timeout is %v, want 5s", Timeout)
	}
}
