package notes

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// fakeServer is the notes API, just enough to check what the client sends.
type fakeServer struct {
	mu         sync.Mutex
	posted     []map[string]any
	votes      []string
	deliveries int
	pulls      []string
	remote     []Note
}

func (f *fakeServer) handler(t *testing.T) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		if r.Header.Get("Authorization") != "Bearer crt_"+strings.Repeat("a", 40) {
			w.WriteHeader(401)
			return
		}
		body, _ := io.ReadAll(r.Body)
		switch {
		case r.Method == "POST" && r.URL.Path == "/v1/notes":
			var in map[string]any
			json.Unmarshal(body, &in)
			f.posted = append(f.posted, in)
			json.NewEncoder(w).Encode(map[string]any{"merged": false, "note": map[string]any{
				"id": "srv-" + in["clientId"].(string), "clientId": in["clientId"], "repo": in["repo"],
				"kind": in["kind"], "text": in["text"], "scope": in["scope"], "status": "active", "rev": 3,
				"createdAt": t0, "expiresAt": t0.Add(SwarmTTL),
			}})
		case r.Method == "POST" && strings.HasSuffix(r.URL.Path, "/vote"):
			f.votes = append(f.votes, r.URL.Path)
			w.Write([]byte(`{"note":{"id":"srv-x","status":"active"}}`))
		case r.Method == "POST" && r.URL.Path == "/v1/notes/deliveries":
			var in struct{ Items []any }
			json.Unmarshal(body, &in)
			f.deliveries += len(in.Items)
			w.Write([]byte(`{"stored":1}`))
		case r.Method == "GET" && r.URL.Path == "/v1/notes":
			f.pulls = append(f.pulls, r.URL.RawQuery)
			json.NewEncoder(w).Encode(map[string]any{"notes": f.remote, "cursor": 9})
		default:
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
			w.WriteHeader(404)
		}
	})
}

func TestSyncPushesNotesVotesAndDeliveriesThenPullsSinceTheCursor(t *testing.T) {
	home := t.TempDir()
	f := &fakeServer{remote: []Note{{ID: "srv-b", ClientID: "from-b", Repo: "acme/shop", Kind: "fact",
		Text: "staging DB is read-only", Scope: "repo", Status: "active", CreatedAt: t0, ExpiresAt: t0.Add(RepoTTL), Rev: 9}}}
	srv := httptest.NewServer(f.handler(t))
	defer srv.Close()
	cfg := config.Config{Server: srv.URL, Token: "crt_" + strings.Repeat("a", 40)}

	ix := Open(home)
	TouchSession(home, Hook{Event: "UserPromptSubmit", SessionID: "s1", Agent: "claude", Cwd: "/w", Repo: "acme/shop", Prompt: "staging db read-only check"}, t0)
	n, _ := ix.Add(Note{Repo: "acme/shop", Kind: "pitfall", Text: "tests need docker", Scope: "swarm", SessionID: "s1", Agent: "claude"}, t0)
	ix.QueueVote(Vote{NoteID: "srv-z", Vote: "confirm", SessionID: "s1"})
	Deliver(home, "s1", "", t0, func(Note) bool { return false }) // nothing relevant yet: no delivery

	if err := Sync(context.Background(), srv.Client(), cfg, home, "inst-1", t0, false); err != nil {
		t.Fatal(err)
	}
	if len(f.posted) != 1 || f.posted[0]["clientId"] != n.ClientID || f.posted[0]["installationId"] != "inst-1" {
		t.Fatalf("posted %+v", f.posted)
	}
	if len(f.votes) != 1 || f.votes[0] != "/v1/notes/srv-z/vote" {
		t.Fatalf("votes %+v", f.votes)
	}
	if len(f.pulls) != 1 || !strings.Contains(f.pulls[0], "since=0") || !strings.Contains(f.pulls[0], "repo=acme%2Fshop") {
		t.Fatalf("pulls %+v", f.pulls)
	}
	got, _ := ix.Notes("acme/shop")
	if len(got) != 2 {
		t.Fatalf("index after sync %+v", got)
	}
	for _, g := range got {
		if g.ClientID == n.ClientID && (!g.Sent || g.ID == "") {
			t.Fatalf("own note not marked sent: %+v", g)
		}
	}
	// What arrived is delivered to the live session, and that delivery goes up next time.
	if text, _ := Deliver(home, "s1", "", t0, func(Note) bool { return false }); !strings.Contains(text, "read-only") {
		t.Fatalf("pulled note not delivered: %q", text)
	}

	// Within the throttle window nothing is pulled again; sent notes aren't resent.
	if err := Sync(context.Background(), srv.Client(), cfg, home, "inst-1", t0.Add(10*time.Second), false); err != nil {
		t.Fatal(err)
	}
	if len(f.pulls) != 1 || len(f.posted) != 1 || f.deliveries != 1 {
		t.Fatalf("second sync: pulls %d, posted %d, deliveries %d", len(f.pulls), len(f.posted), f.deliveries)
	}
	if err := Sync(context.Background(), srv.Client(), cfg, home, "inst-1", t0.Add(time.Minute), false); err != nil {
		t.Fatal(err)
	}
	if len(f.pulls) != 2 || !strings.Contains(f.pulls[1], "since=9") {
		t.Fatalf("after the window: %+v", f.pulls)
	}
}

func TestSyncKeepsEverythingWhenTheServerIsDown(t *testing.T) {
	home := t.TempDir()
	ix := Open(home)
	TouchSession(home, Hook{Event: "SessionStart", SessionID: "s1", Agent: "claude", Cwd: "/w", Repo: "acme/shop"}, t0)
	ix.Add(Note{Repo: "acme/shop", Kind: "fact", Text: "x", Scope: "swarm"}, t0)
	cfg := config.Config{Server: "http://127.0.0.1:1", Token: "crt_" + strings.Repeat("a", 40)}
	if err := Sync(context.Background(), nil, cfg, home, "inst-1", t0, false); err == nil {
		t.Fatal("want an error with the server down")
	}
	got, _ := ix.Notes("acme/shop")
	if len(got) != 1 || got[0].Sent {
		t.Fatalf("a note was lost or marked sent: %+v", got)
	}
}
