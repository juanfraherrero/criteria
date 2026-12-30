// Package notes is the client side of live notes (docs/live-notes.md): notes
// agents write while they work, kept in a local index, routed to the sessions
// they're relevant to, delivered through hooks, and synced with the server.
// Everything here is local and fast: hooks call it on every tool call.
package notes

import (
	"crypto/rand"
	"fmt"
	"os"
	"time"
)

// TTLs: how long a note lives after it's written or last confirmed.
const (
	SwarmTTL = 24 * time.Hour
	RepoTTL  = 14 * 24 * time.Hour
)

// MaxText caps a note, as the server does.
const MaxText = 600

// Kinds of notes.
var Kinds = []string{"pitfall", "fix", "fact", "warning"}

// Note is one note, as the server sends it, plus Sent (local only).
type Note struct {
	ID            string    `json:"id,omitempty"` // the server's; empty until sent
	ClientID      string    `json:"clientId"`     // stable everywhere: tools and votes use it
	Repo          string    `json:"repo"`
	Swarm         string    `json:"swarm,omitempty"`
	Kind          string    `json:"kind"`
	Text          string    `json:"text"`
	Files         []string  `json:"files,omitempty"`
	Commit        string    `json:"commit,omitempty"`
	Branch        string    `json:"branch,omitempty"`
	Scope         string    `json:"scope"` // swarm | repo
	Agent         string    `json:"agent,omitempty"`
	SessionID     string    `json:"sessionId,omitempty"` // the author's session (the agent's id)
	Author        string    `json:"author,omitempty"`    // the author's login, from the server
	Confirmations int       `json:"confirmations"`
	Refutations   int       `json:"refutations"`
	Rediscoveries int       `json:"rediscoveries"`
	Status        string    `json:"status"` // active | refuted
	CreatedAt     time.Time `json:"createdAt"`
	ExpiresAt     time.Time `json:"expiresAt"`
	Rev           int64     `json:"rev,omitempty"`
	Sent          bool      `json:"sent,omitempty"`
}

// Live: active and not expired.
func (n Note) Live(now time.Time) bool {
	return n.Status == "active" && now.Before(n.ExpiresAt)
}

// Expiry is when a note of this scope expires if written (or confirmed) at t.
func Expiry(scope string, t time.Time) time.Time {
	if scope == "repo" {
		return t.Add(RepoTTL)
	}
	return t.Add(SwarmTTL)
}

// Voted applies a vote the way the server does: a confirmation extends the
// note's life (never shortens it); it's refuted at two refutations or more
// refutations than confirmations.
func (n Note) Voted(vote string, at time.Time) Note {
	switch vote {
	case "confirm":
		n.Confirmations++
		if e := Expiry(n.Scope, at); e.After(n.ExpiresAt) {
			n.ExpiresAt = e
		}
	case "refute":
		n.Refutations++
	}
	if n.Refutations >= 2 || n.Refutations > n.Confirmations {
		n.Status = "refuted"
	}
	return n
}

// Enabled is false with CRITERIA_NOTES=0: no instructions, no deliveries.
func Enabled() bool { return os.Getenv("CRITERIA_NOTES") != "0" }

// ValidKind reports whether k is one of Kinds.
func ValidKind(k string) bool {
	for _, x := range Kinds {
		if x == k {
			return true
		}
	}
	return false
}

func newID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
