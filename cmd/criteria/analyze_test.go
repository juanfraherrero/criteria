package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/juanfraherrero/criteria/internal/config"
)

func TestAnalyzeSyncsAnalyzesAttemptsThenRunsThePipeline(t *testing.T) {
	token := strings.Repeat("t", 32)
	var calls []string
	var pipelineBody, insightsBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		calls = append(calls, r.URL.Path)
		switch r.URL.Path {
		case "/v1/analysis/sync":
			w.Write([]byte(`{"features":{"total":3,"merged":2,"closed":1,"open":0},"attempts":{"merged":2,"closed":1,"abandoned":0,"in_progress":1}}`))
		case "/v1/analysis/insights":
			json.NewDecoder(r.Body).Decode(&insightsBody)
			w.Write([]byte(`{"repo":"acme/shop","analyzed":3,"skipped":1,"categories":{}}`))
		case "/v1/analysis/pipeline":
			json.NewDecoder(r.Body).Decode(&pipelineBody)
			w.Write([]byte(`{"categories":[{"category":"tests","attempts":4,"nodes":2}],"alarms":{"newCategory":false},
				"extract":{"nodes":[{"skipped":false,"counts":{"friction":1,"pattern":2,"contrast":0}},{"skipped":true,"counts":{}}]}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	var out strings.Builder
	err := analyze(context.Background(), srv.Client(), config.Config{Server: srv.URL, Token: token},
		analyzeOptions{Repo: "acme/shop", MinSplit: 3, MinLeaf: 2, UI: "https://ui.example"}, &out)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(calls, ",") != "/v1/analysis/harness,/v1/analysis/sync,/v1/analysis/insights,/v1/analysis/pipeline" {
		t.Fatalf("calls: %v", calls)
	}
	if insightsBody["repo"] != "acme/shop" || len(insightsBody) != 1 {
		t.Fatalf("insights body: %v", insightsBody)
	}
	if pipelineBody["repo"] != "acme/shop" || pipelineBody["minSplit"] != 3.0 || pipelineBody["minLeaf"] != 2.0 {
		t.Fatalf("pipeline body: %v", pipelineBody)
	}
	for _, want := range []string{"features: 3 (2 merged", "analyzed: 3 new (1 without a developer prompt)", "insights: 3 written on 1 groups (1 unchanged)", "https://ui.example"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("output lacks %q:\n%s", want, out.String())
		}
	}
	if strings.Contains(out.String(), token) {
		t.Fatal("output leaks the token")
	}
}

func TestAnalyzeLinksToTheServersOwnUI(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{}`))
	}))
	defer srv.Close()

	var out strings.Builder
	err := analyze(context.Background(), srv.Client(), config.Config{Server: srv.URL + "/", Token: strings.Repeat("t", 32)},
		analyzeOptions{Repo: "acme/shop"}, &out)
	if err != nil {
		t.Fatal(err)
	}
	if want := srv.URL + "/ui/insights?repo=acme%2Fshop"; !strings.Contains(out.String(), want) {
		t.Fatalf("output lacks %q:\n%s", want, out.String())
	}
	if strings.Contains(out.String(), "app.criteria.ar") {
		t.Fatal("links to the hosted UI")
	}
}

func TestAnalyzeStopsWhenSyncFails(t *testing.T) {
	var pipelineCalled bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/analysis/pipeline" {
			pipelineCalled = true
		}
		http.Error(w, `{"message":"repo not allowed"}`, http.StatusForbidden)
	}))
	defer srv.Close()

	var out strings.Builder
	err := analyze(context.Background(), srv.Client(), config.Config{Server: srv.URL, Token: strings.Repeat("t", 32)},
		analyzeOptions{Repo: "acme/shop"}, &out)
	if err == nil || !strings.Contains(err.Error(), "sync: server answered 403") {
		t.Fatalf("err: %v", err)
	}
	if pipelineCalled {
		t.Fatal("pipeline ran after a failed sync")
	}
}

func TestAnalyzeOmitsUnsetSplitThresholds(t *testing.T) {
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/analysis/pipeline" {
			json.NewDecoder(r.Body).Decode(&body)
		}
		w.Write([]byte(`{}`))
	}))
	defer srv.Close()
	if err := analyze(context.Background(), srv.Client(), config.Config{Server: srv.URL, Token: strings.Repeat("t", 32)},
		analyzeOptions{Repo: "acme/shop"}, &strings.Builder{}); err != nil {
		t.Fatal(err)
	}
	if _, ok := body["minSplit"]; ok {
		t.Fatalf("minSplit sent when unset: %v", body)
	}
}

func TestAnalyzeStopsWhenAttemptAnalysisFails(t *testing.T) {
	var pipelineCalled bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/analysis/sync":
			w.Write([]byte(`{}`))
		case "/v1/analysis/pipeline":
			pipelineCalled = true
			w.Write([]byte(`{}`))
		default:
			http.Error(w, `{"message":"no model key"}`, http.StatusInternalServerError)
		}
	}))
	defer srv.Close()

	err := analyze(context.Background(), srv.Client(), config.Config{Server: srv.URL, Token: strings.Repeat("t", 32)},
		analyzeOptions{Repo: "acme/shop"}, &strings.Builder{})
	if err == nil || !strings.Contains(err.Error(), "attempts: server answered 500") {
		t.Fatalf("err: %v", err)
	}
	if pipelineCalled {
		t.Fatal("pipeline ran after the attempt analysis failed")
	}
}
