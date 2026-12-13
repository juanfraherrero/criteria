package eval

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"

	"github.com/juanfraherrero/criteria/internal/config"
)

// Seed is what the server knows of a recorded session: GET /v1/eval/seed/:id.
type Seed struct {
	SessionID   string   `json:"sessionId"`
	Repo        string   `json:"repo"`
	BaseCommit  string   `json:"baseCommit"`
	Prompt      string   `json:"prompt"`
	AdviceBlock string   `json:"adviceBlock"` // "" when the server doesn't keep it
	Feature     *Feature `json:"feature"`     // nil without a linked pull request
}

// Feature is the pull request the session's attempt ended in.
type Feature struct {
	PRNumber    int      `json:"prNumber"`
	Merged      bool     `json:"merged"`
	MergeCommit string   `json:"mergeCommit"`
	TestFiles   []string `json:"testFiles"`
}

// FetchSeed asks the server for a session's seed.
func FetchSeed(ctx context.Context, client *http.Client, cfg config.Config, session string) (Seed, error) {
	var s Seed
	if !cfg.Sends() {
		return s, fmt.Errorf("no server configured (criteria install --server URL --token TOKEN)")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.Server+"/v1/eval/seed/"+url.PathEscape(session), nil)
	if err != nil {
		return s, err
	}
	req.Header.Set("Authorization", "Bearer "+cfg.Token)
	res, err := client.Do(req)
	if err != nil {
		return s, err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	switch {
	case res.StatusCode == http.StatusNotFound:
		return s, fmt.Errorf("the server doesn't know session %q", session)
	case res.StatusCode != http.StatusOK:
		return s, fmt.Errorf("seed: server answered %d", res.StatusCode)
	}
	if err := json.Unmarshal(body, &s); err != nil {
		return s, fmt.Errorf("seed: %w", err)
	}
	switch {
	case s.Repo == "":
		return s, fmt.Errorf("session %q has no repo recorded", session)
	case s.BaseCommit == "":
		return s, fmt.Errorf("session %q has no base commit recorded", session)
	case s.Prompt == "":
		return s, fmt.Errorf("session %q has no developer prompt", session)
	}
	return s, nil
}
