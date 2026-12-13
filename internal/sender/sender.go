// Package sender sends the spool to the server's ingest API
// (docs/ingest-api.md) and empties it once everything is acknowledged.
//
// One sender runs at a time (a lock in $CRITERIA_HOME). It reads the spool from
// where the last one stopped (sent.json), sends it in batches, and moves on
// only past what the server answered for: on a network error, a 5xx or a 401
// nothing moves, and the next run sends the same events again, which the
// server stores once by (installation, seq).
package sender

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/user"
	"path/filepath"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/event"
	"github.com/juanfraherrero/criteria/internal/gitref"
	"github.com/juanfraherrero/criteria/internal/lock"
	"github.com/juanfraherrero/criteria/internal/store"
)

const (
	StateFile = "sent.json"
	LockName  = "flush"

	maxEvents = 500     // the server's limit per batch
	maxBody   = 8 << 20 // under the server's 10 MB, leaving room for the envelope
	maxRun    = 45 * time.Second
)

// ErrBusy means another sender is running; it will send these records too.
var ErrBusy = errors.New("another criteria flush is running")

// Sender sends one installation's spool.
type Sender struct {
	Home    string
	Config  config.Config
	Version string
	Client  *http.Client
	Log     func(error) // where problems go: errors.log (hooks can't print)
	Now     func() time.Time
}

// Result says what one Flush did.
type Result struct {
	Batches    int
	Accepted   int // stored by the server now
	Duplicates int // already stored (a resend)
	Rejected   int // refused by the server, one by one, logged
	Skipped    int // never sent: unreadable, or spooled before records had a seq
	Pending    bool
}

type state struct {
	Offset int64             `json:"offset"` // bytes of the spool already sent
	Turns  map[string]string `json:"turns"`  // transcript → last prompt id seen in it
}

type wireEvent struct {
	Seq        int64           `json:"seq"`
	Agent      string          `json:"agent"`
	Kind       string          `json:"kind"`
	SessionID  string          `json:"sessionId"`
	SubagentID string          `json:"subagentId,omitempty"`
	TurnID     string          `json:"turnId,omitempty"`
	ReadAt     string          `json:"readAt"`
	File       string          `json:"file,omitempty"`
	Git        *gitref.Ref     `json:"git,omitempty"` // hooks: where the session stood in git
	Payload    json.RawMessage `json:"payload"`
}

type installation struct {
	ID      string `json:"id"`
	Host    string `json:"host"`
	OSUser  string `json:"osUser"`
	Version string `json:"thoughtVersion"` // The v1 wire key is fixed.
}

type answer struct {
	Accepted   int `json:"accepted"`
	Duplicates int `json:"duplicates"`
	Rejected   []struct {
		Seq    int64    `json:"seq"`
		Issues []string `json:"issues"`
	} `json:"rejected"`
}

// Flush sends everything in the spool. It returns ErrBusy if another sender
// holds the lock, and an error when the server couldn't take a batch: what
// was sent before stays sent, the rest waits for the next run.
func (s Sender) Flush() (Result, error) {
	var res Result
	if !s.Config.Sends() {
		return res, errors.New("no server configured: criteria install --server URL --token TOKEN")
	}
	err := lock.With(filepath.Join(s.Home, LockName), 0, func() error {
		var err error
		res, err = s.flush()
		return err
	})
	if err != nil && lock.IsTimeout(err) {
		return res, ErrBusy
	}
	return res, err
}

func (s Sender) flush() (Result, error) {
	var res Result
	now := s.now()
	deadline := now.Add(maxRun)
	inst, err := s.installation()
	if err != nil {
		return res, err
	}
	st := s.loadState()
	spool := filepath.Join(s.Home, store.SpoolFile)
	limit := maxEvents

	for {
		if s.now().After(deadline) {
			res.Pending = true
			return res, nil // the next hook starts another run
		}
		b, err := s.nextBatch(spool, &st, limit, &res)
		if err != nil {
			return res, err
		}
		if b.end == st.Offset { // nothing left
			return res, s.emptySpool(spool, &st)
		}
		if len(b.events) == 0 { // only skipped lines: move past them
			st.Offset, st.Turns = b.end, b.turns
			if err := s.saveState(st); err != nil {
				return res, err
			}
			continue
		}
		status, body, err := s.post(inst, b.events)
		if err != nil {
			return res, fmt.Errorf("sending to %s: %w", s.Config.Server, err)
		}
		switch {
		case status == http.StatusOK:
			var a answer
			if err := json.Unmarshal(body, &a); err != nil {
				return res, fmt.Errorf("the server's answer isn't JSON: %w", err)
			}
			res.Batches++
			res.Accepted += a.Accepted
			res.Duplicates += a.Duplicates
			res.Rejected += len(a.Rejected)
			for _, r := range a.Rejected {
				s.log(fmt.Errorf("server rejected seq %d: %v", r.Seq, r.Issues))
			}
		case status == http.StatusRequestEntityTooLarge && len(b.events) > 1:
			limit = max(1, len(b.events)/2) // resend from the same place, in smaller batches
			continue
		case status == http.StatusBadRequest || status == http.StatusRequestEntityTooLarge:
			// Resending can't fix it: log it and drop the batch, so it doesn't
			// hold back everything after it.
			res.Rejected += len(b.events)
			s.log(fmt.Errorf("server refused a batch of %d (seq %d–%d), dropped: %d %s",
				len(b.events), b.events[0].Seq, b.events[len(b.events)-1].Seq, status, clip(body)))
		default: // 401, 5xx, …: keep everything for the next run
			return res, fmt.Errorf("server answered %d: %s", status, clip(body))
		}
		st.Offset, st.Turns = b.end, b.turns
		if err := s.saveState(st); err != nil {
			return res, err
		}
		limit = maxEvents
	}
}

type batch struct {
	events []wireEvent
	end    int64             // spool offset after the batch's last line
	turns  map[string]string // turn hints as of end
}

// nextBatch reads complete lines from the spool at st.Offset, up to limit
// events and maxBody bytes.
func (s Sender) nextBatch(spool string, st *state, limit int, res *Result) (batch, error) {
	b := batch{end: st.Offset, turns: copyMap(st.Turns)}
	f, err := os.Open(spool)
	if errors.Is(err, fs.ErrNotExist) {
		st.Offset, b.end = 0, 0
		return b, nil
	}
	if err != nil {
		return b, err
	}
	defer f.Close()
	if info, err := f.Stat(); err == nil && info.Size() < st.Offset {
		st.Offset, b.end = 0, 0 // the spool was emptied or replaced: start over
	}
	if _, err := f.Seek(st.Offset, io.SeekStart); err != nil {
		return b, err
	}
	r := bufio.NewReaderSize(f, 1<<20)
	size := 0
	for len(b.events) < limit {
		line, err := r.ReadBytes('\n')
		if err == io.EOF {
			break // a line still being written: the next run gets it whole
		}
		if err != nil {
			return b, err
		}
		ev, ok := s.wire(line, b.turns)
		if !ok {
			res.Skipped++
			b.end += int64(len(line))
			continue
		}
		n := len(ev.Payload) + 512
		if len(b.events) > 0 && size+n > maxBody {
			break
		}
		b.events = append(b.events, ev)
		size += n
		b.end += int64(len(line))
	}
	return b, nil
}

// wire turns a spool line into the API's event, or false for a line that
// can't be sent: unreadable, spooled before records had a seq, or missing
// what the server requires (it would refuse the whole batch for it).
func (s Sender) wire(line []byte, turns map[string]string) (wireEvent, bool) {
	var r event.Record
	if err := json.Unmarshal(line, &r); err != nil || r.Seq <= 0 {
		return wireEvent{}, false
	}
	if (r.Agent != "claude" && r.Agent != "codex") || r.SessionID == "" || len(r.SessionID) > 200 ||
		len(r.AgentID) > 200 {
		return wireEvent{}, false
	}
	readAt, err := time.Parse(time.RFC3339Nano, r.ReceivedAt)
	if err != nil {
		return wireEvent{}, false
	}
	ev := wireEvent{
		Seq:        r.Seq,
		Agent:      r.Agent,
		Kind:       r.Kind,
		SessionID:  r.SessionID,
		SubagentID: r.AgentID,
		ReadAt:     readAt.UTC().Format(time.RFC3339Nano),
	}
	switch r.Kind {
	case event.KindHook, event.KindTurn, event.KindUsage:
		ev.Payload = r.Payload
		if r.Git != nil && len(r.Git.Repo) <= 300 && len(r.Git.Branch) <= 300 && len(r.Git.Commit) <= 64 {
			ev.Git = r.Git // the server's limits: beyond them, the batch would be refused
		}
	case event.KindTranscript:
		ev.Payload = r.Line
		if len(r.Source) <= 1024 {
			ev.File = r.Source
		}
		// Not every line names its turn: Claude's assistant lines carry no
		// promptId, and most Codex rollout lines no payload.turn_id. The last
		// one seen in the same transcript is their turn.
		var p struct {
			PromptID string `json:"promptId"`
			Payload  struct {
				TurnID string `json:"turn_id"`
			} `json:"payload"`
		}
		if json.Unmarshal(r.Line, &p) == nil {
			for _, id := range []string{p.PromptID, p.Payload.TurnID} {
				if id != "" && len(id) <= 200 {
					turns[r.Source] = id
				}
			}
		}
		ev.TurnID = turns[r.Source]
	default:
		return wireEvent{}, false
	}
	if len(ev.Payload) == 0 {
		return wireEvent{}, false
	}
	return ev, true
}

func (s Sender) post(inst installation, events []wireEvent) (int, []byte, error) {
	body, err := json.Marshal(struct {
		Installation installation `json:"installation"`
		Events       []wireEvent  `json:"events"`
	}{inst, events})
	if err != nil {
		return 0, nil, err
	}
	req, err := http.NewRequest(http.MethodPost, s.Config.Server+"/v1/events", bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+s.Config.Token)
	req.Header.Set("User-Agent", "criteria/"+s.Version)
	client := s.Client
	if client == nil {
		client = &http.Client{Timeout: 30 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	answer, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return resp.StatusCode, answer, err
}

// emptySpool truncates the spool once everything in it was sent, under the
// lock hooks write with, so a record written meanwhile is never lost.
func (s Sender) emptySpool(spool string, st *state) error {
	if st.Offset == 0 {
		return nil
	}
	return lock.With(spool, 10*time.Second, func() error {
		info, err := os.Stat(spool)
		if err != nil || info.Size() != st.Offset {
			return nil // new records arrived: the next run sends them, then empties
		}
		if err := os.Truncate(spool, 0); err != nil {
			return err
		}
		st.Offset = 0
		return s.saveState(*st)
	})
}

func (s Sender) installation() (installation, error) {
	id, err := config.InstallationID(s.Home)
	if err != nil {
		return installation{}, err
	}
	host, _ := os.Hostname()
	name := ""
	if u, err := user.Current(); err == nil {
		name = u.Username
	}
	return installation{ID: id, Host: trim(host, 255), OSUser: trim(name, 255), Version: trim(s.Version, 64)}, nil
}

func (s Sender) loadState() state {
	st := state{Turns: map[string]string{}}
	b, err := os.ReadFile(filepath.Join(s.Home, StateFile))
	if err == nil && json.Unmarshal(b, &st) != nil {
		s.log(fmt.Errorf("%s is unreadable: sending the spool from the start", StateFile))
		st = state{}
	}
	if st.Turns == nil {
		st.Turns = map[string]string{}
	}
	return st
}

func (s Sender) saveState(st state) error {
	b, err := json.Marshal(st)
	if err != nil {
		return err
	}
	path := filepath.Join(s.Home, StateFile)
	if err := os.WriteFile(path+".tmp", b, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

func (s Sender) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s Sender) log(err error) {
	if s.Log != nil && err != nil {
		s.Log(err)
	}
}

func copyMap(m map[string]string) map[string]string {
	c := make(map[string]string, len(m))
	for k, v := range m {
		c[k] = v
	}
	return c
}

func clip(b []byte) string {
	if len(b) > 300 {
		return string(b[:300]) + "…"
	}
	return string(b)
}

func trim(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}
