package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/gitref"
)

// analyzeTimeout bounds each step: the pipeline calls a model per node.
const analyzeTimeout = 15 * time.Minute

// runAnalyze is `criteria analyze`: it syncs the repository's pull requests
// (POST /v1/analysis/sync), analyzes each attempt not analyzed yet
// (POST /v1/analysis/insights) and then rebuilds its groups and insights
// (POST /v1/analysis/pipeline), with the server and token from config.json.
// The pipeline only groups analyzed attempts, so skipping the middle step
// leaves a new repository with nothing to show.
func runAnalyze(args []string, out io.Writer) error {
	fl := flag.NewFlagSet("analyze", flag.ContinueOnError)
	repo := fl.String("repo", "", "owner/name to analyze (default: this directory's origin remote)")
	minSplit := fl.Int("min-split", 0, "split a group while it has at least this many attempts (default: the server's)")
	minLeaf := fl.Int("min-leaf", 0, "smallest group a split may leave (default: the server's)")
	if err := fl.Parse(args); err != nil {
		return err
	}
	if *repo == "" {
		cwd, err := os.Getwd()
		if err != nil {
			return err
		}
		if *repo = gitref.Read(cwd).Repo; *repo == "" {
			return errors.New("analyze: not in a git repository with an origin remote; pass --repo owner/name")
		}
	}
	h, err := home()
	if err != nil {
		return err
	}
	cfg, err := config.Load(h)
	if err != nil {
		return err
	}
	if !cfg.Sends() || cfg.Token == "" {
		return errors.New("analyze: no server configured; run `criteria install --server URL --token TOKEN` first")
	}
	// The results are in the server's own UI; CRITERIA_UI points elsewhere.
	ui := os.Getenv("CRITERIA_UI")
	return analyze(context.Background(), &http.Client{Timeout: analyzeTimeout}, cfg, analyzeOptions{
		Repo: *repo, MinSplit: *minSplit, MinLeaf: *minLeaf, UI: ui,
	}, out)
}

type analyzeOptions struct {
	Repo              string
	MinSplit, MinLeaf int
	UI                string
}

type syncResult struct {
	Features struct {
		Total, Merged, Closed, Open int
	} `json:"features"`
	Attempts map[string]int `json:"attempts"`
}

type attemptsResult struct {
	Analyzed int `json:"analyzed"`
	Skipped  int `json:"skipped"`
}

type pipelineResult struct {
	Categories []struct {
		Category string `json:"category"`
		Attempts int    `json:"attempts"`
		Nodes    int    `json:"nodes"`
	} `json:"categories"`
	Alarms struct {
		NewCategory bool `json:"newCategory"`
	} `json:"alarms"`
	Extract struct {
		Nodes []struct {
			Skipped bool           `json:"skipped"`
			Counts  map[string]int `json:"counts"`
		} `json:"nodes"`
	} `json:"extract"`
}

func analyze(ctx context.Context, c *http.Client, cfg config.Config, o analyzeOptions, out io.Writer) error {
	fmt.Fprintf(out, "Analyzing %s on %s\n\n", o.Repo, cfg.Server)

	fmt.Fprintln(out, "1/3 sync: pull requests and the sessions behind them…")
	var s syncResult
	if err := postJSON(ctx, c, cfg, "/v1/analysis/sync", map[string]any{"repo": o.Repo}, &s); err != nil {
		return fmt.Errorf("sync: %w", err)
	}
	fmt.Fprintf(out, "    features: %d (%d merged, %d closed, %d open)\n",
		s.Features.Total, s.Features.Merged, s.Features.Closed, s.Features.Open)
	fmt.Fprintf(out, "    attempts: %d merged, %d closed, %d abandoned, %d in progress\n\n",
		s.Attempts["merged"], s.Attempts["closed"], s.Attempts["abandoned"], s.Attempts["in_progress"])

	fmt.Fprintln(out, "2/3 attempts: what each attempt did and how it went (calls a model for new ones)…")
	var a attemptsResult
	if err := postJSON(ctx, c, cfg, "/v1/analysis/insights", map[string]any{"repo": o.Repo}, &a); err != nil {
		return fmt.Errorf("attempts: %w", err)
	}
	fmt.Fprintf(out, "    analyzed: %d new (%d without a developer prompt)\n\n", a.Analyzed, a.Skipped)

	fmt.Fprintln(out, "3/3 pipeline: grouping and insights (this calls a model, it can take a few minutes)…")
	body := map[string]any{"repo": o.Repo}
	if o.MinSplit > 0 {
		body["minSplit"] = o.MinSplit
	}
	if o.MinLeaf > 0 {
		body["minLeaf"] = o.MinLeaf
	}
	var p pipelineResult
	if err := postJSON(ctx, c, cfg, "/v1/analysis/pipeline", body, &p); err != nil {
		return fmt.Errorf("pipeline: %w", err)
	}
	for _, cat := range p.Categories {
		fmt.Fprintf(out, "    %-12s %3d attempts, %2d groups\n", cat.Category, cat.Attempts, cat.Nodes)
	}
	written, redone := 0, 0
	for _, n := range p.Extract.Nodes {
		if n.Skipped {
			continue
		}
		redone++
		for _, v := range n.Counts {
			written += v
		}
	}
	fmt.Fprintf(out, "    insights: %d written on %d groups (%d unchanged)\n",
		written, redone, len(p.Extract.Nodes)-redone)
	if p.Alarms.NewCategory {
		fmt.Fprintln(out, "    alarm: many attempts fit no category; a new kind of task may be appearing")
	}
	if o.UI != "" {
		fmt.Fprintf(out, "\nDone. See them at %s (pick %s)\n", o.UI, o.Repo)
	} else {
		fmt.Fprintf(out, "\nDone. See them at %s/ui/insights?%s\n", strings.TrimRight(cfg.Server, "/"), url.Values{"repo": {o.Repo}}.Encode())
	}
	return nil
}

func postJSON(ctx context.Context, c *http.Client, cfg config.Config, path string, body, into any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.Server+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+cfg.Token)
	res, err := c.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return err
	}
	if res.StatusCode != http.StatusOK {
		msg := strings.TrimSpace(string(data))
		if len(msg) > 300 {
			msg = msg[:300] + "…"
		}
		return fmt.Errorf("server answered %s: %s", res.Status, msg)
	}
	return json.Unmarshal(data, into)
}
