package sender

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/event"
	"github.com/juanfraherrero/criteria/internal/gitref"
	"github.com/juanfraherrero/criteria/internal/lock"
	"github.com/juanfraherrero/criteria/internal/store"
)

const token = "0123456789abcdef0123456789abcdef"

type sentBatch struct {
	Installation struct {
		ID      string `json:"id"`
		Version string `json:"thoughtVersion"`
	} `json:"installation"`
	Events []wireEvent `json:"events"`
}

// fakeServer answers like the ingest API: with answer(batch) when set, or by
// accepting every event. It records each batch it got.
type fakeServer struct {
	*httptest.Server
	mu      sync.Mutex
	batches []sentBatch
	answer  func(b sentBatch) (int, string)
}

func newServer(t *testing.T) *fakeServer {
	f := &fakeServer{}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/events" || r.Header.Get("Authorization") != "Bearer "+token {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var b sentBatch
		body, _ := io.ReadAll(r.Body)
		if r.UserAgent() != "criteria/test" {
			t.Errorf("user agent = %q", r.UserAgent())
		}
		if err := json.Unmarshal(body, &b); err != nil {
			t.Errorf("batch isn't JSON: %v", err)
		}
		f.mu.Lock()
		f.batches = append(f.batches, b)
		answer := f.answer
		f.mu.Unlock()
		status, out := http.StatusOK, ""
		if answer != nil {
			status, out = answer(b)
		}
		if out == "" {
			out = `{"accepted":` + itoa(len(b.Events)) + `,"duplicates":0,"rejected":[]}`
		}
		w.WriteHeader(status)
		io.WriteString(w, out)
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeServer) events() []wireEvent {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []wireEvent
	for _, b := range f.batches {
		out = append(out, b.Events...)
	}
	return out
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

func newSender(t *testing.T, srv *fakeServer) (Sender, *[]string) {
	home := t.TempDir()
	var logged []string
	return Sender{
		Home:    home,
		Config:  config.Config{Server: srv.URL, Token: token},
		Version: "test",
		Log:     func(err error) { logged = append(logged, err.Error()) },
	}, &logged
}

func hook(session, name string) event.Record {
	return event.Record{
		Kind: event.KindHook, Agent: "claude", SessionID: session, Event: name,
		ReceivedAt: "2026-12-13T01:00:00.123456Z",
		Payload:    json.RawMessage(`{"session_id":"` + session + `","hook_event_name":"` + name + `"}`),
	}
}

func line(session, source, agentID, raw string) event.Record {
	return event.Record{
		Kind: event.KindTranscript, Agent: "claude", SessionID: session, AgentID: agentID,
		ReceivedAt: "2026-12-13T01:00:01Z", Source: source, Line: json.RawMessage(raw),
	}
}

func spoolSize(t *testing.T, home string) int64 {
	info, err := os.Stat(filepath.Join(home, store.SpoolFile))
	if err != nil {
		t.Fatal(err)
	}
	return info.Size()
}

func TestFlushSendsTheSpoolAndEmptiesIt(t *testing.T) {
	srv := newServer(t)
	s, logged := newSender(t, srv)
	sub := "/t/s1/subagents/agent-a1.jsonl"
	if err := store.JSONL(s.Home).Write(
		hook("s1", "UserPromptSubmit"),
		line("s1", "/t/s1.jsonl", "", `{"type":"user","promptId":"p1"}`),
		line("s1", "/t/s1.jsonl", "", `{"type":"assistant"}`),        // no promptId: takes p1
		line("s1", sub, "a1", `{"type":"assistant","agentId":"a1"}`), // another file: no hint yet
		event.Record{
			Kind: event.KindUsage, Agent: "codex", SessionID: "s2", ReceivedAt: "2026-12-13T01:00:02Z",
			Payload: json.RawMessage(`{"threadId":"s2","nativeUsageUsdMicros":10000}`),
		},
	); err != nil {
		t.Fatal(err)
	}
	res, err := s.Flush()
	if err != nil {
		t.Fatal(err)
	}
	if res.Batches != 1 || res.Accepted != 5 || len(*logged) != 0 {
		t.Fatalf("result %+v, logged %v", res, *logged)
	}
	got := srv.events()
	if len(got) != 5 {
		t.Fatalf("sent %d events", len(got))
	}
	if e := got[0]; e.Seq != 1 || e.Kind != "hook" || e.Agent != "claude" || e.SessionID != "s1" ||
		e.ReadAt != "2026-12-13T01:00:00.123456Z" || !strings.Contains(string(e.Payload), "UserPromptSubmit") {
		t.Errorf("hook event %+v", e)
	}
	if e := got[1]; e.Kind != "transcript" || e.File != "/t/s1.jsonl" || e.TurnID != "p1" {
		t.Errorf("user line %+v", e)
	}
	if e := got[2]; e.TurnID != "p1" {
		t.Errorf("assistant line has turn %q, want p1 carried from the user line", e.TurnID)
	}
	if e := got[3]; e.SubagentID != "a1" || e.TurnID != "" {
		t.Errorf("subagent line %+v", e)
	}
	if e := got[4]; e.Kind != "usage" || e.Agent != "codex" || e.SessionID != "s2" ||
		string(e.Payload) != `{"threadId":"s2","nativeUsageUsdMicros":10000}` {
		t.Errorf("usage snapshot %+v", e)
	}
	inst := srv.batches[0].Installation
	if inst.ID == "" || inst.Version != "test" {
		t.Errorf("installation %+v", inst)
	}
	if spoolSize(t, s.Home) != 0 {
		t.Error("spool not emptied after everything was sent")
	}
	// Nothing left: a second flush sends nothing.
	if res, err := s.Flush(); err != nil || res.Batches != 0 {
		t.Fatalf("second flush: %+v, %v", res, err)
	}
}

func TestFlushKeepsTheSpoolWhenTheServerFails(t *testing.T) {
	for _, status := range []int{http.StatusInternalServerError, http.StatusUnauthorized, http.StatusServiceUnavailable} {
		srv := newServer(t)
		srv.answer = func(sentBatch) (int, string) { return status, `{"message":"no"}` }
		s, _ := newSender(t, srv)
		if err := store.JSONL(s.Home).Write(hook("s1", "Stop"), hook("s1", "SessionEnd")); err != nil {
			t.Fatal(err)
		}
		size := spoolSize(t, s.Home)
		if _, err := s.Flush(); err == nil {
			t.Fatalf("%d: want an error", status)
		}
		if spoolSize(t, s.Home) != size || s.loadState().Offset != 0 {
			t.Fatalf("%d: the spool or the offset moved", status)
		}
		// The server is back: the same events go, with the same seqs.
		srv.answer = nil
		if res, err := s.Flush(); err != nil || res.Accepted != 2 {
			t.Fatalf("%d: retry %+v, %v", status, res, err)
		}
		ev := srv.events()
		if last := ev[len(ev)-2:]; last[0].Seq != 1 || last[1].Seq != 2 {
			t.Fatalf("%d: resent seqs %d, %d; want 1, 2", status, last[0].Seq, last[1].Seq)
		}
	}
}

func TestFlushWithoutTheServerRunning(t *testing.T) {
	srv := newServer(t)
	s, _ := newSender(t, srv)
	srv.Close()
	if err := store.JSONL(s.Home).Write(hook("s1", "Stop")); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Flush(); err == nil {
		t.Fatal("want an error")
	}
	if spoolSize(t, s.Home) == 0 {
		t.Fatal("the spool was emptied though nothing was sent")
	}
}

func TestFlushLogsRejectedEventsAndDropsRefusedBatches(t *testing.T) {
	srv := newServer(t)
	srv.answer = func(b sentBatch) (int, string) {
		return http.StatusOK, `{"accepted":1,"duplicates":0,"rejected":[{"seq":2,"issues":["payload.hook_event_name: required"]}]}`
	}
	s, logged := newSender(t, srv)
	if err := store.JSONL(s.Home).Write(hook("s1", "Stop"), hook("s1", "Stop")); err != nil {
		t.Fatal(err)
	}
	res, err := s.Flush()
	if err != nil || res.Accepted != 1 || res.Rejected != 1 {
		t.Fatalf("%+v, %v", res, err)
	}
	if len(*logged) != 1 || !strings.Contains((*logged)[0], "seq 2") {
		t.Fatalf("logged %v", *logged)
	}

	// A 400 can't be fixed by resending: the batch is logged and dropped.
	srv.answer = func(sentBatch) (int, string) { return http.StatusBadRequest, `{"message":["events: bad"]}` }
	if err := store.JSONL(s.Home).Write(hook("s1", "Stop")); err != nil {
		t.Fatal(err)
	}
	if res, err := s.Flush(); err != nil || res.Rejected != 1 {
		t.Fatalf("400: %+v, %v", res, err)
	}
	if spoolSize(t, s.Home) != 0 || !strings.Contains((*logged)[1], "dropped") {
		t.Fatalf("400 batch not dropped: logged %v", *logged)
	}
}

func TestFlushSplitsABatchTheServerFindsTooLarge(t *testing.T) {
	srv := newServer(t)
	srv.answer = func(b sentBatch) (int, string) {
		if len(b.Events) > 2 {
			return http.StatusRequestEntityTooLarge, ""
		}
		return http.StatusOK, ""
	}
	s, _ := newSender(t, srv)
	recs := make([]event.Record, 5)
	for i := range recs {
		recs[i] = hook("s1", "PreToolUse")
	}
	if err := store.JSONL(s.Home).Write(recs...); err != nil {
		t.Fatal(err)
	}
	res, err := s.Flush()
	if err != nil || res.Accepted != 5 {
		t.Fatalf("%+v, %v", res, err)
	}
	if spoolSize(t, s.Home) != 0 {
		t.Fatal("spool not emptied")
	}
}

func TestFlushSendsAtMost500PerBatch(t *testing.T) {
	srv := newServer(t)
	s, _ := newSender(t, srv)
	recs := make([]event.Record, 1203)
	for i := range recs {
		recs[i] = hook("s1", "PreToolUse")
	}
	if err := store.JSONL(s.Home).Write(recs...); err != nil {
		t.Fatal(err)
	}
	res, err := s.Flush()
	if err != nil || res.Batches != 3 || res.Accepted != 1203 {
		t.Fatalf("%+v, %v", res, err)
	}
	for _, b := range srv.batches {
		if len(b.Events) > maxEvents {
			t.Fatalf("a batch of %d", len(b.Events))
		}
	}
}

func TestFlushSkipsLinesItCantSend(t *testing.T) {
	srv := newServer(t)
	s, _ := newSender(t, srv)
	spool := filepath.Join(s.Home, store.SpoolFile)
	// Written before records had a seq, and a line that isn't JSON.
	legacy := `{"kind":"hook","agent":"claude","received_at":"2026-12-13T01:00:00Z","session_id":"s0","payload":{}}` + "\n" + "not json\n"
	if err := os.WriteFile(spool, []byte(legacy), 0o600); err != nil {
		t.Fatal(err)
	}
	noSession := hook("", "Stop") // the server would refuse the whole batch for it
	if err := store.JSONL(s.Home).Write(noSession, hook("s1", "Stop")); err != nil {
		t.Fatal(err)
	}
	res, err := s.Flush()
	if err != nil || res.Skipped != 3 || res.Accepted != 1 {
		t.Fatalf("%+v, %v", res, err)
	}
	if got := srv.events(); len(got) != 1 || got[0].SessionID != "s1" {
		t.Fatalf("sent %+v", got)
	}
}

func TestFlushKeepsRecordsWrittenWhileItSends(t *testing.T) {
	srv := newServer(t)
	s, _ := newSender(t, srv)
	st := store.JSONL(s.Home)
	once := sync.Once{}
	srv.answer = func(sentBatch) (int, string) {
		once.Do(func() {
			if err := st.Write(hook("s1", "Late")); err != nil { // a hook fires mid-send
				t.Error(err)
			}
		})
		return http.StatusOK, ""
	}
	if err := st.Write(hook("s1", "Stop")); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Flush(); err != nil {
		t.Fatal(err)
	}
	got := srv.events()
	if len(got) != 2 || !strings.Contains(string(got[1].Payload), "Late") {
		t.Fatalf("sent %d events; the one written mid-send must go too", len(got))
	}
	if spoolSize(t, s.Home) != 0 {
		t.Fatal("spool not emptied at the end")
	}
}

func TestOnlyOneFlushAtATime(t *testing.T) {
	srv := newServer(t)
	s, _ := newSender(t, srv)
	err := lock.With(filepath.Join(s.Home, LockName), time.Second, func() error {
		_, err := s.Flush()
		return err
	})
	if err != ErrBusy {
		t.Fatalf("got %v, want ErrBusy", err)
	}
}

func TestFlushCarriesCodexTurnsToRolloutLines(t *testing.T) {
	srv := newServer(t)
	s, _ := newSender(t, srv)
	rollout := "/c/rollout.jsonl"
	codex := func(raw string) event.Record {
		r := line("c1", rollout, "", raw)
		r.Agent = "codex"
		return r
	}
	if err := store.JSONL(s.Home).Write(
		codex(`{"timestamp":"2026-12-13T03:50:12Z","type":"session_meta","payload":{"id":"c1"}}`),
		codex(`{"timestamp":"2026-12-13T03:50:13Z","type":"event_msg","payload":{"type":"task_started","turn_id":"t1"}}`),
		codex(`{"timestamp":"2026-12-13T03:50:14Z","type":"response_item","payload":{"type":"message"}}`),
	); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Flush(); err != nil {
		t.Fatal(err)
	}
	got := srv.events()
	if got[0].TurnID != "" || got[1].TurnID != "t1" || got[2].TurnID != "t1" {
		t.Fatalf("turns %q %q %q; want none before the turn starts, then t1", got[0].TurnID, got[1].TurnID, got[2].TurnID)
	}
}

func TestFlushSendsWhereTheSessionStoodInGit(t *testing.T) {
	srv := newServer(t)
	s, _ := newSender(t, srv)
	withGit := hook("s1", "UserPromptSubmit")
	withGit.Git = &gitref.Ref{Repo: "acme/shop", Branch: "feat/export", Commit: strings.Repeat("a", 40)}
	tooLong := hook("s1", "SessionStart")
	tooLong.Git = &gitref.Ref{Repo: "acme/shop", Branch: strings.Repeat("b", 301)}
	if err := store.JSONL(s.Home).Write(withGit, tooLong, hook("s1", "Stop")); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Flush(); err != nil {
		t.Fatal(err)
	}
	got := srv.events()
	if len(got) != 3 {
		t.Fatalf("sent %d events, want 3", len(got))
	}
	if g := got[0].Git; g == nil || *g != *withGit.Git {
		t.Errorf("prompt hook git %+v, want %+v", g, withGit.Git)
	}
	if got[1].Git != nil || got[2].Git != nil {
		t.Errorf("a ref past the server's limits, or none, is not sent: %+v, %+v", got[1].Git, got[2].Git)
	}
}
