package notes

import (
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"
)

var t0 = time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)

func live(text string, files ...string) Note {
	return Note{ClientID: "n-" + text, Repo: "acme/shop", Kind: "pitfall", Text: text, Files: files,
		Scope: "swarm", Status: "active", SessionID: "author", CreatedAt: t0, ExpiresAt: t0.Add(24 * time.Hour)}
}

func session(intent string, files ...string) Session {
	return Session{ID: "s1", Agent: "claude", Repo: "acme/shop", Intent: intent, Files: files,
		StartedAt: t0.Add(-time.Hour), LastSeen: t0}
}

func TestScoreRanksSharedFilesAndTopicAboveTheThreshold(t *testing.T) {
	s := session("add CSV export to the orders page", "internal/orders/export.go")
	same := Score(live("export tests need TZ=UTC or the CSV dates shift", "internal/orders/export.go"), s, t0)
	topic := Score(live("the orders CSV export must escape quotes"), s, t0)
	other := Score(live("billing webhook retries need an idempotency key"), s, t0)
	if same < Threshold || topic < Threshold {
		t.Fatalf("relevant notes under the threshold: file %.2f, topic %.2f", same, topic)
	}
	if other >= Threshold {
		t.Fatalf("an unrelated note of the same repo reached the threshold: %.2f", other)
	}
	if !(same > topic && topic > other) {
		t.Fatalf("order: file %.2f, topic %.2f, other %.2f", same, topic, other)
	}
}

func TestScoreAnExplicitSwarmReachesOnAnyTopicOverlap(t *testing.T) {
	s := session("refactor the orders service")
	n := live("orders service tests need docker running")
	without := Score(n, s, t0)
	s.Swarm, n.Swarm = "board-42", "board-42"
	with := Score(n, s, t0)
	if with < Threshold || with <= without {
		t.Fatalf("explicit swarm %.2f, without %.2f", with, without)
	}
	n.Swarm = "board-7" // another declared swarm
	if Score(n, s, t0) >= Threshold {
		t.Fatal("a note of another declared swarm with little overlap reached the threshold")
	}
}

func TestScoreNeverForOtherRepositoriesDeadOrNotYetActiveSessions(t *testing.T) {
	s := session("add CSV export", "export.go")
	n := live("CSV export needs TZ=UTC", "export.go")
	n.Repo = "acme/other"
	if Score(n, s, t0) != 0 {
		t.Fatal("a note of another repository scored")
	}
	n = live("CSV export needs TZ=UTC", "export.go")
	n.Status = "refuted"
	if Score(n, s, t0) != 0 {
		t.Fatal("a refuted note scored")
	}
	n.Status = "active"
	if Score(n, s, t0.Add(25*time.Hour)) != 0 {
		t.Fatal("an expired note scored")
	}
}

func TestIndexAddsMergesFromTheServerAndPrunesExpired(t *testing.T) {
	home := t.TempDir()
	ix := Open(home)
	n, err := ix.Add(Note{Repo: "acme/shop", Kind: "fix", Text: "run make deps first", Scope: "repo"}, t0)
	if err != nil {
		t.Fatal(err)
	}
	if n.ClientID == "" || n.Status != "active" || !n.ExpiresAt.Equal(t0.Add(RepoTTL)) {
		t.Fatalf("new note %+v", n)
	}
	// The server's copy wins (votes, status) but keeps the client id.
	remote := n
	remote.ID, remote.Confirmations, remote.Rev, remote.Sent = "srv-1", 2, 7, true
	gone := live("old")
	gone.ClientID, gone.ExpiresAt = "old", t0.Add(-time.Minute)
	if err := ix.Merge("acme/shop", []Note{remote, gone}, 7, t0); err != nil {
		t.Fatal(err)
	}
	got, _ := ix.Notes("acme/shop")
	if len(got) != 1 || got[0].ID != "srv-1" || got[0].Confirmations != 2 {
		t.Fatalf("after merge %+v", got)
	}
	if c, _ := ix.Cursor("acme/shop"); c != 7 {
		t.Fatalf("cursor %d", c)
	}
}

func TestIndexIsSafeForParallelHooks(t *testing.T) {
	ix := Open(t.TempDir())
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if _, err := ix.Add(Note{Repo: "acme/shop", Kind: "fact", Text: strings.Repeat("x", i+1), Scope: "swarm"}, t0); err != nil {
				t.Error(err)
			}
		}(i)
	}
	wg.Wait()
	if got, _ := ix.Notes("acme/shop"); len(got) != 20 {
		t.Fatalf("%d notes after 20 parallel writes", len(got))
	}
}

func TestSessionsRememberTheFirstPromptFilesAndAreFoundByDirectory(t *testing.T) {
	home := t.TempDir()
	hook := Hook{Event: "SessionStart", SessionID: "s1", Agent: "claude", Cwd: "/w/one", Repo: "acme/shop", Commit: "abc"}
	if _, err := TouchSession(home, hook, t0); err != nil {
		t.Fatal(err)
	}
	hook.Event, hook.Prompt = "UserPromptSubmit", "add CSV export"
	TouchSession(home, hook, t0.Add(time.Second))
	hook.Prompt = "now also PDF" // a later prompt doesn't replace the task
	TouchSession(home, hook, t0.Add(2*time.Second))
	hook.Event, hook.Prompt = "PostToolUse", ""
	hook.ToolInput = json.RawMessage(`{"file_path":"/w/one/internal/orders/export.go"}`)
	s, err := TouchSession(home, hook, t0.Add(3*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	if s.Intent != "add CSV export" || s.Repo != "acme/shop" || len(s.Files) != 1 || s.Files[0] != "internal/orders/export.go" {
		t.Fatalf("session %+v", s)
	}
	other := Hook{Event: "SessionStart", SessionID: "s2", Agent: "codex", Cwd: "/w/two", Repo: "acme/shop"}
	TouchSession(home, other, t0.Add(4*time.Second))
	if got, ok := FindSession(home, "/w/one/internal", t0.Add(5*time.Second)); !ok || got.ID != "s1" {
		t.Fatalf("by directory: %+v %v", got, ok)
	}
	t.Setenv("CRITERIA_SESSION_ID", "s2")
	if got, ok := FindSession(home, "/elsewhere", t0.Add(5*time.Second)); !ok || got.ID != "s2" {
		t.Fatalf("by CRITERIA_SESSION_ID: %+v %v", got, ok)
	}
}

func TestDeliverSendsRelevantNotesOnceToEachContext(t *testing.T) {
	home := t.TempDir()
	ix := Open(home)
	TouchSession(home, Hook{Event: "UserPromptSubmit", SessionID: "s1", Agent: "claude", Cwd: "/w", Repo: "acme/shop", Prompt: "add CSV export to orders"}, t0)
	ix.Add(live("orders CSV export needs TZ=UTC", "export.go"), t0)
	ix.Add(live("billing webhooks need idempotency keys"), t0) // not relevant
	mine := live("orders CSV export: my own discovery")
	mine.SessionID = "s1"
	ix.Add(mine, t0) // its author's main context never gets it back
	noStale := func(Note) bool { return false }

	text, err := Deliver(home, "s1", "", t0.Add(time.Minute), noStale)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text, "TZ=UTC") || strings.Contains(text, "idempotency") || strings.Contains(text, "my own") {
		t.Fatalf("delivered:\n%s", text)
	}
	if !strings.Contains(text, "unverified") || !strings.Contains(text, "criteria_note_vote") {
		t.Fatalf("a delivery must say the notes are unverified and how to vote:\n%s", text)
	}
	if again, _ := Deliver(home, "s1", "", t0.Add(2*time.Minute), noStale); again != "" {
		t.Fatalf("delivered twice:\n%s", again)
	}
	// A subagent of the same session is another context: it gets it too,
	// and also the note its main context wrote.
	sub, _ := Deliver(home, "s1", "agent-7", t0.Add(2*time.Minute), noStale)
	if !strings.Contains(sub, "TZ=UTC") || !strings.Contains(sub, "my own") {
		t.Fatalf("subagent got:\n%s", sub)
	}
	if q := ix.PendingDeliveries(); len(q) != 3 {
		t.Fatalf("%d deliveries queued for the server, want 3", len(q))
	}
}

func TestDeliverCapsAndMarksPossiblyStaleNotes(t *testing.T) {
	home := t.TempDir()
	ix := Open(home)
	TouchSession(home, Hook{Event: "UserPromptSubmit", SessionID: "s1", Agent: "claude", Cwd: "/w", Repo: "acme/shop", Prompt: "orders export csv"}, t0)
	for i := 0; i < 5; i++ {
		ix.Add(live(strings.Repeat("orders export csv ", 1)+string(rune('a'+i)), "export.go"), t0)
	}
	text, _ := Deliver(home, "s1", "", t0, func(n Note) bool { return true })
	if c := strings.Count(text, "\n- "); c != MaxPerDelivery {
		t.Fatalf("%d notes in one delivery, want %d:\n%s", c, MaxPerDelivery, text)
	}
	if !strings.Contains(text, "possibly stale") {
		t.Fatalf("stale notes not marked:\n%s", text)
	}
	if len(text) > MaxDeliveryChars {
		t.Fatalf("delivery of %d chars", len(text))
	}
}

func TestVotesAndExpiryFollowTheRules(t *testing.T) {
	n := live("x")
	n = n.Voted("confirm", t0.Add(10*time.Hour))
	if n.Confirmations != 1 || !n.ExpiresAt.Equal(t0.Add(34*time.Hour)) {
		t.Fatalf("a confirmation extends a swarm note: %+v", n)
	}
	n = n.Voted("refute", t0).Voted("refute", t0)
	if n.Status != "refuted" {
		t.Fatalf("two refutations: %+v", n)
	}
	m := live("y").Voted("confirm", t0).Voted("confirm", t0).Voted("refute", t0)
	if m.Status != "active" {
		t.Fatal("one refutation against two confirmations buries a note")
	}
	if Expiry("repo", t0) != t0.Add(RepoTTL) || Expiry("swarm", t0) != t0.Add(SwarmTTL) {
		t.Fatal("TTLs")
	}
}

func TestInstructionsNameTheToolsAndTheWriteRule(t *testing.T) {
	text := Instructions("acme/shop")
	for _, want := range []string{"criteria_note_write", "criteria_note_search", "criteria_note_vote", "criteria note write", "non-obvious", "acme/shop"} {
		if !strings.Contains(text, want) {
			t.Errorf("instructions lack %q", want)
		}
	}
	if len(text) > 1500 {
		t.Errorf("instructions are %d chars: keep them short", len(text))
	}
}
