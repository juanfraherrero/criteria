package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/harness"
)

// fakeBroker is a server without an API key: its insights step needs two
// model calls, which it hands out on /next and waits for. It rejects the
// first answer to the first job, like a schema mismatch.
type fakeBroker struct {
	mu       sync.Mutex
	jobs     chan harness.Job
	answers  map[string]chan map[string]any
	rejected bool
	polls    int
	auth     []string
}

func newFakeBroker() *fakeBroker {
	return &fakeBroker{jobs: make(chan harness.Job, 4), answers: map[string]chan map[string]any{}}
}

func (b *fakeBroker) ask(id string) map[string]any {
	ch := make(chan map[string]any, 1)
	b.mu.Lock()
	b.answers[id] = ch
	b.mu.Unlock()
	b.jobs <- harness.Job{ID: id, Model: "claude-haiku-5-5", System: "sys", Prompt: "prompt " + id, Schema: json.RawMessage(`{"type":"object"}`)}
	select {
	case a := <-ch:
		return a
	case <-time.After(5 * time.Second):
		return nil
	}
}

func (b *fakeBroker) handler(t *testing.T) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		b.mu.Lock()
		b.auth = append(b.auth, r.Header.Get("Authorization"))
		b.mu.Unlock()
		switch {
		case r.URL.Path == "/v1/analysis/harness":
			w.Write([]byte(`{"model":"harness","embeddings":false}`))
		case r.URL.Path == "/v1/analysis/harness/next":
			b.mu.Lock()
			b.polls++
			b.mu.Unlock()
			select {
			case j := <-b.jobs:
				json.NewEncoder(w).Encode(map[string]any{"job": j})
			case <-time.After(50 * time.Millisecond):
				w.WriteHeader(http.StatusNoContent)
			}
		case strings.HasPrefix(r.URL.Path, "/v1/analysis/harness/jobs/"):
			id := strings.TrimPrefix(r.URL.Path, "/v1/analysis/harness/jobs/")
			var body map[string]any
			json.NewDecoder(r.Body).Decode(&body)
			b.mu.Lock()
			if id == "j1" && !b.rejected && body["error"] == nil {
				b.rejected = true
				b.mu.Unlock()
				w.WriteHeader(http.StatusUnprocessableEntity)
				w.Write([]byte(`{"message":"no","issues":"✖ name: Too small"}`))
				return
			}
			ch := b.answers[id]
			b.mu.Unlock()
			ch <- body
			w.Write([]byte(`{"status":"done"}`))
		case r.URL.Path == "/v1/analysis/sync":
			w.Write([]byte(`{"features":{},"attempts":{}}`))
		case r.URL.Path == "/v1/analysis/insights":
			a1, a2 := b.ask("j1"), b.ask("j2")
			if a1 == nil || a2 == nil {
				http.Error(w, `{"message":"no answer"}`, http.StatusBadGateway)
				return
			}
			out1, _ := json.Marshal(a1["output"])
			if string(out1) != `{"name":"second try"}` || a2["error"] != "claude exited 1" {
				t.Errorf("answers: %v / %v", a1, a2)
			}
			w.Write([]byte(`{"analyzed":2,"skipped":0}`))
		case r.URL.Path == "/v1/analysis/pipeline":
			w.Write([]byte(`{"categories":[],"alarms":{},"extract":{"nodes":[]}}`))
		default:
			http.NotFound(w, r)
		}
	}
}

func TestAnalyzeAnswersAKeylessServersModelCallsWithTheLocalAgent(t *testing.T) {
	b := newFakeBroker()
	srv := httptest.NewServer(b.handler(t))
	defer srv.Close()

	var mu sync.Mutex
	var feedbacks []string
	run := func(_ context.Context, job harness.Job, feedback string) (json.RawMessage, harness.Usage, error) {
		mu.Lock()
		feedbacks = append(feedbacks, job.ID+":"+feedback)
		mu.Unlock()
		if job.ID == "j2" {
			return nil, harness.Usage{}, errors.New("claude exited 1")
		}
		if feedback == "" {
			return json.RawMessage(`{"name":""}`), harness.Usage{}, nil
		}
		return json.RawMessage(`{"name":"second try"}`), harness.Usage{InputTokens: 5}, nil
	}
	token := testToken('h')
	var out strings.Builder
	err := analyze(context.Background(), srv.Client(), config.Config{Server: srv.URL, Token: token},
		analyzeOptions{Repo: "acme/shop", Workers: 2, Harness: func() (string, harnessRun, error) { return "claude", run, nil }}, &out)
	if err != nil {
		t.Fatalf("%v\n%s", err, out.String())
	}
	mu.Lock()
	got := strings.Join(feedbacks, "|")
	mu.Unlock()
	if !strings.Contains(got, "j1:|") || !strings.Contains(got, "j1:✖ name: Too small") {
		t.Fatalf("the rejected answer's issues weren't fed back: %q", got)
	}
	for _, want := range []string{"no API key: claude on this machine answers", "one group per category", "claude answered 1 model calls (1 failed)"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("output lacks %q:\n%s", want, out.String())
		}
	}
	for _, a := range b.auth {
		if a != "Bearer "+token {
			t.Fatalf("a request without the token: %q", a)
		}
	}
}

func TestAnalyzeWithoutALocalAgentSaysWhy(t *testing.T) {
	srv := httptest.NewServer(newFakeBroker().handler(t))
	defer srv.Close()
	err := analyze(context.Background(), srv.Client(), config.Config{Server: srv.URL, Token: testToken('h')},
		analyzeOptions{Repo: "acme/shop", Harness: func() (string, harnessRun, error) {
			return "", nil, errors.New("neither claude nor codex is on PATH")
		}}, &strings.Builder{})
	if err == nil || !strings.Contains(err.Error(), "no API key") || !strings.Contains(err.Error(), "neither claude nor codex") {
		t.Fatalf("err: %v", err)
	}
}

func TestAnalyzeStopsWhenTheServerRefusesTheToken(t *testing.T) {
	var called []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = append(called, r.URL.Path)
		http.Error(w, `{"message":"Unauthorized"}`, http.StatusUnauthorized)
	}))
	defer srv.Close()
	err := analyze(context.Background(), srv.Client(), config.Config{Server: srv.URL, Token: testToken('h')},
		analyzeOptions{Repo: "acme/shop"}, &strings.Builder{})
	if err == nil || len(called) != 1 {
		t.Fatalf("err %v, calls %v", err, called)
	}
}
