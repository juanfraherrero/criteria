package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/harness"
)

// A server without an API key hands its model calls to `criteria analyze`
// (server/src/analysis/broker.ts), which answers them with this machine's
// Claude Code or Codex while the analysis runs.

// harnessRun answers one job; feedback says why the last answer was rejected.
type harnessRun func(ctx context.Context, job harness.Job, feedback string) (json.RawMessage, harness.Usage, error)

type capabilities struct {
	Model      string `json:"model"` // server | harness
	Embeddings bool   `json:"embeddings"`
}

// Polls wait up to 20 s on the server; the client waits a bit longer.
const (
	pollWaitSeconds = 20
	heartbeatEvery  = 20 * time.Second
	answerTries     = 3
)

// serverCapabilities asks what the server does itself. A server that
// doesn't say (older, without the endpoint) calls its own model; the steps
// then report their own errors. A refused token stops here.
func serverCapabilities(ctx context.Context, c *http.Client, cfg config.Config) (capabilities, error) {
	var caps capabilities
	status, err := harnessCall(ctx, c, cfg, http.MethodGet, "/v1/analysis/harness", nil, &caps)
	if status == http.StatusUnauthorized {
		return caps, err
	}
	if err != nil || caps.Model == "" {
		return capabilities{Model: "server", Embeddings: true}, nil
	}
	return caps, nil
}

type harnessStats struct {
	answered, failed atomic.Int64
}

// startHarness makes this machine the organization's harness: it says so
// once (so the server takes model calls from the first request on), then
// `workers` loops take jobs and answer them, and a heartbeat keeps it
// listed while they're busy. stop ends them and waits.
func startHarness(ctx context.Context, cfg config.Config, run harnessRun, workers int, out io.Writer) (stop func() *harnessStats, err error) {
	c := &http.Client{Timeout: (pollWaitSeconds + 15) * time.Second}
	st := &harnessStats{}
	if _, err := harnessCall(ctx, c, cfg, http.MethodGet, "/v1/analysis/harness", nil, &capabilities{}); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(ctx)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() { // heartbeat
		defer wg.Done()
		t := time.NewTicker(heartbeatEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				_, _ = harnessCall(ctx, c, cfg, http.MethodGet, "/v1/analysis/harness", nil, &capabilities{})
			}
		}
	}()
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for ctx.Err() == nil {
				var next struct {
					Job harness.Job `json:"job"`
				}
				status, err := harnessCall(ctx, c, cfg, http.MethodPost, "/v1/analysis/harness/next",
					map[string]any{"waitSeconds": pollWaitSeconds}, &next)
				if ctx.Err() != nil {
					return
				}
				if err != nil {
					time.Sleep(2 * time.Second)
					continue
				}
				if status == http.StatusNoContent {
					continue
				}
				if answerJob(ctx, c, cfg, run, next.Job) {
					st.answered.Add(1)
				} else {
					st.failed.Add(1)
				}
			}
		}()
	}
	return func() *harnessStats {
		cancel()
		wg.Wait()
		return st
	}, nil
}

// answerJob runs the agent and posts its answer, retrying with the
// server's objections when the answer doesn't match the schema.
func answerJob(ctx context.Context, c *http.Client, cfg config.Config, run harnessRun, job harness.Job) bool {
	path := "/v1/analysis/harness/jobs/" + job.ID
	feedback := ""
	for try := 0; try < answerTries; try++ {
		output, usage, err := run(ctx, job, feedback)
		if err != nil {
			_, _ = harnessCall(ctx, c, cfg, http.MethodPost, path, map[string]any{"error": err.Error()}, nil)
			return false
		}
		var rejected struct {
			Issues string `json:"issues"`
		}
		status, err := harnessCall(ctx, c, cfg, http.MethodPost, path,
			map[string]any{"output": output, "usage": usage}, &rejected)
		if status == http.StatusUnprocessableEntity {
			feedback = rejected.Issues
			continue
		}
		return err == nil
	}
	_, _ = harnessCall(ctx, c, cfg, http.MethodPost, path,
		map[string]any{"error": fmt.Sprintf("no answer matched the schema in %d tries: %s", answerTries, feedback)}, nil)
	return false
}

// harnessCall sends a request and decodes a 200 (or 422) body into into.
// It returns the status; any other status than 200 or 204 is an error.
func harnessCall(ctx context.Context, c *http.Client, cfg config.Config, method, path string, body, into any) (int, error) {
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return 0, err
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(cfg.Server, "/")+path, r)
	if err != nil {
		return 0, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Authorization", "Bearer "+cfg.Token)
	res, err := c.Do(req)
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return res.StatusCode, err
	}
	switch res.StatusCode {
	case http.StatusOK, http.StatusUnprocessableEntity:
		if into != nil && len(data) > 0 {
			if err := json.Unmarshal(data, into); err != nil {
				return res.StatusCode, err
			}
		}
		if res.StatusCode == http.StatusOK {
			return res.StatusCode, nil
		}
	case http.StatusNoContent:
		return res.StatusCode, nil
	}
	msg := strings.TrimSpace(string(data))
	if len(msg) > 300 {
		msg = msg[:300] + "…"
	}
	return res.StatusCode, fmt.Errorf("server answered %s: %s", res.Status, msg)
}
