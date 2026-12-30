package notes

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// PullEvery is how often an active machine pulls a repository's notes
// (CRITERIA_NOTES_SYNC_SECONDS).
func PullEvery() time.Duration {
	if s, err := strconv.Atoi(os.Getenv("CRITERIA_NOTES_SYNC_SECONDS")); err == nil && s > 0 {
		return time.Duration(s) * time.Second
	}
	return 30 * time.Second
}

// Sync sends what this machine wrote, voted and delivered, then pulls what
// changed on the server since each repository's cursor (at most every
// PullEvery, unless force). Repositories pulled: those of sessions active in
// the last 12 hours. Anything that fails stays queued for the next time.
func Sync(ctx context.Context, client *http.Client, cfg config.Config, home, installationID string, now time.Time, force bool) error {
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	api := apiClient{client, cfg}
	ix := Open(home)
	st, err := ix.Read()
	if err != nil {
		return err
	}
	var errs []error

	// 1. Notes written here.
	for _, n := range st.Notes {
		if n.Sent || n.SessionID == "" {
			continue
		}
		var res struct {
			Note Note `json:"note"`
		}
		err := api.do(ctx, http.MethodPost, "/v1/notes", map[string]any{
			"clientId": n.ClientID, "repo": n.Repo, "swarm": n.Swarm, "agent": n.Agent, "sessionId": n.SessionID,
			"installationId": installationID, "kind": n.Kind, "text": n.Text, "files": nonNil(n.Files),
			"commit": n.Commit, "branch": n.Branch, "scope": n.Scope,
		}, &res)
		if err != nil {
			errs = append(errs, err)
			if isDown(err) {
				return errors.Join(errs...)
			}
			continue
		}
		sent := res.Note
		_ = ix.Update(func(st *State) error {
			if sent.ID == "" { // an answer without the note: keep ours, mark it sent
				sent = st.Notes[n.ClientID]
			}
			sent.ClientID, sent.Sent = n.ClientID, true
			if res.Note.ClientID != "" && res.Note.ClientID != n.ClientID {
				// Merged into an existing note: the server's copy replaces ours.
				delete(st.Notes, n.ClientID)
				sent.ClientID = res.Note.ClientID
			}
			st.Notes[sent.ClientID] = sent
			return nil
		})
	}

	// 2. Votes and deliveries.
	var keptVotes []Vote
	for _, v := range st.Votes {
		err := api.do(ctx, http.MethodPost, "/v1/notes/"+url.PathEscape(v.NoteID)+"/vote", map[string]any{
			"vote": v.Vote, "reason": v.Reason, "installationId": installationID, "sessionId": v.SessionID,
		}, nil)
		var se statusError
		switch {
		case err == nil, errors.As(err, &se) && (se.code == 404 || se.code == 400):
			// Sent, or a note the server doesn't know: nothing to retry.
		default:
			errs = append(errs, err)
			keptVotes = append(keptVotes, v)
		}
	}
	var keptDeliveries []Delivery
	if len(st.Deliveries) > 0 {
		items := make([]map[string]any, 0, len(st.Deliveries))
		for _, d := range st.Deliveries {
			items = append(items, map[string]any{"noteId": d.NoteID, "sessionId": d.SessionID, "at": d.At})
		}
		if err := api.do(ctx, http.MethodPost, "/v1/notes/deliveries", map[string]any{
			"installationId": installationID, "items": items,
		}, nil); err != nil {
			errs = append(errs, err)
			keptDeliveries = st.Deliveries
		}
	}
	sentVotes, sentDeliveries := len(st.Votes), len(st.Deliveries)
	_ = ix.Update(func(cur *State) error {
		// Keep what failed, plus whatever was queued while we were sending.
		cur.Votes = append(keptVotes, cur.Votes[min(sentVotes, len(cur.Votes)):]...)
		cur.Deliveries = append(keptDeliveries, cur.Deliveries[min(sentDeliveries, len(cur.Deliveries)):]...)
		return nil
	})

	// 3. Pull.
	for _, repo := range activeRepos(home, st, now) {
		if !force && now.Sub(st.LastPull[repo]) < PullEvery() {
			continue
		}
		var res struct {
			Notes  []Note `json:"notes"`
			Cursor int64  `json:"cursor"`
		}
		q := url.Values{"repo": {repo}, "since": {strconv.FormatInt(st.Cursors[repo], 10)}}
		if err := api.do(ctx, http.MethodGet, "/v1/notes?"+q.Encode(), nil, &res); err != nil {
			errs = append(errs, err)
			continue
		}
		if err := ix.Merge(repo, res.Notes, res.Cursor, now); err != nil {
			errs = append(errs, err)
			continue
		}
		_ = ix.Update(func(st *State) error {
			st.LastPull[repo] = now
			return nil
		})
	}
	return errors.Join(errs...)
}

// activeRepos: the repositories of sessions seen in the last 12 hours.
func activeRepos(home string, st *State, now time.Time) []string {
	seen := map[string]bool{}
	var out []string
	entries, _ := os.ReadDir(sessionsDir(home))
	for _, e := range entries {
		s, err := loadSession(sessionsDir(home) + string(os.PathSeparator) + e.Name())
		if err != nil || s.Repo == "" || now.Sub(s.LastSeen) > activeFor || seen[s.Repo] {
			continue
		}
		seen[s.Repo] = true
		out = append(out, s.Repo)
	}
	return out
}

// SearchRemote asks the server (embeddings when it has them).
func SearchRemote(ctx context.Context, client *http.Client, cfg config.Config, repo, query string, files []string) ([]Note, error) {
	if client == nil {
		client = &http.Client{Timeout: 3 * time.Second}
	}
	var res struct {
		Notes []Note `json:"notes"`
	}
	err := apiClient{client, cfg}.do(ctx, http.MethodPost, "/v1/notes/search",
		map[string]any{"repo": repo, "query": query, "files": nonNil(files)}, &res)
	return res.Notes, err
}

type apiClient struct {
	http *http.Client
	cfg  config.Config
}

type statusError struct {
	code int
	msg  string
}

func (e statusError) Error() string {
	return fmt.Sprintf("notes: server answered %d: %s", e.code, e.msg)
}

type downError struct{ err error }

func (e downError) Error() string { return "notes: " + e.err.Error() }
func (e downError) Unwrap() error { return e.err }

func isDown(err error) bool { var d downError; return errors.As(err, &d) }

func (c apiClient) do(ctx context.Context, method, path string, body, out any) error {
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.cfg.Server+path, r)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.cfg.Token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return downError{err}
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return statusError{resp.StatusCode, string(bytes.TrimSpace(b[:min(len(b), 300)]))}
	}
	if out != nil && len(b) > 0 {
		return json.Unmarshal(b, out)
	}
	return nil
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
