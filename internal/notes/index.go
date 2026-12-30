package notes

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"time"

	"github.com/juanfraherrero/criteria/internal/lock"
)

// lockWait: hooks of one session run in parallel; none waits long for another.
const lockWait = 2 * time.Second

// Vote is a vote waiting to go to the server.
type Vote struct {
	NoteID    string `json:"noteId"` // the note's clientId (or server id)
	Vote      string `json:"vote"`   // confirm | refute
	Reason    string `json:"reason,omitempty"`
	SessionID string `json:"sessionId"`
}

// Delivery records that a note was shown to a session, for the server's
// rediscovery rate.
type Delivery struct {
	NoteID    string    `json:"noteId"`
	SessionID string    `json:"sessionId"`
	At        time.Time `json:"at"`
}

// State is the local index: notes by clientId, the server cursor and the last
// pull per repository, and what waits to be sent.
type State struct {
	Notes      map[string]Note      `json:"notes"`
	Cursors    map[string]int64     `json:"cursors"`
	LastPull   map[string]time.Time `json:"lastPull"`
	Votes      []Vote               `json:"votes,omitempty"`
	Deliveries []Delivery           `json:"deliveries,omitempty"`
}

// Index is ~/.criteria/notes/index.json: a cache of the server's notes for the
// repositories this machine works on (the server is the source of truth).
type Index struct{ path string }

func Open(home string) *Index {
	return &Index{path: filepath.Join(home, "notes", "index.json")}
}

func (ix *Index) load() (*State, error) {
	st := &State{}
	b, err := os.ReadFile(ix.path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if len(b) > 0 {
		if err := json.Unmarshal(b, st); err != nil {
			st = &State{} // a damaged cache is rebuilt from the server
		}
	}
	if st.Notes == nil {
		st.Notes = map[string]Note{}
	}
	if st.Cursors == nil {
		st.Cursors = map[string]int64{}
	}
	if st.LastPull == nil {
		st.LastPull = map[string]time.Time{}
	}
	return st, nil
}

// Read returns the state without locking (a consistent snapshot: writes are
// atomic renames).
func (ix *Index) Read() (*State, error) { return ix.load() }

// Update changes the state under the index lock and saves it atomically.
func (ix *Index) Update(fn func(*State) error) error {
	if err := os.MkdirAll(filepath.Dir(ix.path), 0o700); err != nil {
		return err
	}
	return lock.With(ix.path, lockWait, func() error {
		st, err := ix.load()
		if err != nil {
			return err
		}
		if err := fn(st); err != nil {
			return err
		}
		return writeJSON(ix.path, st)
	})
}

func writeJSON(path string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := path + ".tmp" + newID()[:8]
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	// Hooks read the index without the lock; on Windows a rename over a file
	// someone has open fails for a moment, so retry briefly.
	for i := 0; ; i++ {
		err = os.Rename(tmp, path)
		if err == nil || runtime.GOOS != "windows" || i == 20 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// Add stores a new local note, filling in its id, status and expiry, and
// drops expired notes.
func (ix *Index) Add(n Note, now time.Time) (Note, error) {
	if n.ClientID == "" {
		n.ClientID = newID()
	}
	if n.Scope == "" {
		n.Scope = "swarm"
	}
	if n.Status == "" {
		n.Status = "active"
	}
	if n.CreatedAt.IsZero() {
		n.CreatedAt = now
	}
	if n.ExpiresAt.IsZero() {
		n.ExpiresAt = Expiry(n.Scope, n.CreatedAt)
	}
	err := ix.Update(func(st *State) error {
		prune(st, now)
		st.Notes[n.ClientID] = n
		return nil
	})
	return n, err
}

// Merge takes the server's notes for a repository (they win: votes, status,
// expiry) and its new cursor.
func (ix *Index) Merge(repo string, notes []Note, cursor int64, now time.Time) error {
	return ix.Update(func(st *State) error {
		for _, n := range notes {
			if n.ClientID == "" {
				n.ClientID = n.ID
			}
			n.Sent = true
			st.Notes[n.ClientID] = n
		}
		if cursor > st.Cursors[repo] {
			st.Cursors[repo] = cursor
		}
		prune(st, now)
		return nil
	})
}

func prune(st *State, now time.Time) {
	for id, n := range st.Notes {
		if !now.Before(n.ExpiresAt) {
			delete(st.Notes, id)
		}
	}
}

// Notes of a repository, oldest first.
func (ix *Index) Notes(repo string) ([]Note, error) {
	st, err := ix.load()
	if err != nil {
		return nil, err
	}
	return notesOf(st, repo), nil
}

func notesOf(st *State, repo string) []Note {
	var out []Note
	for _, n := range st.Notes {
		if n.Repo == repo {
			out = append(out, n)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].ClientID < out[j].ClientID
		}
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out
}

// Find a note by clientId or server id.
func (ix *Index) Find(id string) (Note, bool) {
	st, err := ix.load()
	if err != nil {
		return Note{}, false
	}
	return find(st, id)
}

func find(st *State, id string) (Note, bool) {
	if n, ok := st.Notes[id]; ok {
		return n, true
	}
	for _, n := range st.Notes {
		if n.ID != "" && n.ID == id {
			return n, true
		}
	}
	return Note{}, false
}

// Cursor is the server revision this machine has for a repository.
func (ix *Index) Cursor(repo string) (int64, error) {
	st, err := ix.load()
	if err != nil {
		return 0, err
	}
	return st.Cursors[repo], nil
}

// QueueVote keeps a vote until the next sync.
func (ix *Index) QueueVote(v Vote) error {
	return ix.Update(func(st *State) error {
		st.Votes = append(st.Votes, v)
		return nil
	})
}

// PendingDeliveries are the deliveries not sent yet.
func (ix *Index) PendingDeliveries() []Delivery {
	st, err := ix.load()
	if err != nil {
		return nil
	}
	return st.Deliveries
}
