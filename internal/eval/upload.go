package eval

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"

	"github.com/juanfraherrero/criteria/internal/config"
)

// upload is the body of POST /v1/analysis/replays (server/src/analysis/replays.ts).
type upload struct {
	Repo       string      `json:"repo"`
	Experiment string      `json:"experiment"`
	Model      string      `json:"model"`
	Runs       []uploadRun `json:"runs"`
}

type uploadRun struct {
	Task        string     `json:"task"`
	Side        string     `json:"side"`
	Run         int        `json:"run"`
	Prompt      string     `json:"prompt"`
	SessionID   *string    `json:"sessionId"`
	CostUSD     *float64   `json:"costUsd"`
	Turns       *int       `json:"turns"`
	DurationS   float64    `json:"durationS"`
	CheckPassed bool       `json:"checkPassed"`
	PatchLines  int        `json:"patchLines"`
	Evaluation  Evaluation `json:"evaluation"`
}

const maxPrompt = 10_000

// BuildUpload turns outcomes into the upload body. Shadows that couldn't run
// are left out.
func BuildUpload(seed Seed, experiment, task, model string, outcomes []Outcome) (upload, bool) {
	prompt := seed.Prompt
	if r := []rune(prompt); len(r) > maxPrompt {
		prompt = string(r[:maxPrompt])
	}
	u := upload{Repo: seed.Repo, Experiment: experiment, Model: model}
	for _, o := range outcomes {
		if o.Err != nil {
			continue
		}
		var sid *string
		if o.AgentSession != "" {
			sid = &o.AgentSession
		}
		u.Runs = append(u.Runs, uploadRun{Task: task, Side: o.Side, Run: o.Run, Prompt: prompt,
			SessionID: sid, CostUSD: o.CostUSD, Turns: o.Turns, DurationS: o.DurationS,
			CheckPassed: o.CheckPassed, PatchLines: o.PatchLines, Evaluation: o.Evaluation})
	}
	return u, len(u.Runs) > 0
}

// Upload sends the body to the server; it replaces earlier runs of the same
// experiment and task.
func Upload(ctx context.Context, client *http.Client, cfg config.Config, u upload) error {
	body, err := json.Marshal(u)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.Server+"/v1/analysis/replays", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+cfg.Token)
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 1024))
		return fmt.Errorf("upload: server answered %d: %s", res.StatusCode, bytes.TrimSpace(b))
	}
	return nil
}
