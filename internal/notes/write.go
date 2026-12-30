package notes

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode"
)

// MaxWritesPerSession: a session writing more is flooding (the server
// enforces the same).
const MaxWritesPerSession = 10

// WriteInput is what an agent sends to criteria_note_write.
type WriteInput struct {
	Text  string   `json:"text"`
	Kind  string   `json:"kind"`
	Files []string `json:"files,omitempty"`
	Scope string   `json:"scope,omitempty"`
}

// Write stores a note from a session in the local index (instantly visible to
// agents on this machine). A note saying what a live one already says
// confirms it instead (merged = true). The server gets it on the next sync.
func Write(home string, s Session, in WriteInput, now time.Time) (n Note, merged bool, err error) {
	text := strings.TrimSpace(in.Text)
	switch {
	case s.Repo == "":
		return n, false, errors.New("this session has no GitHub repository (origin): notes belong to a repository")
	case text == "":
		return n, false, errors.New("text is empty: say what you discovered, in one or two sentences")
	case len(text) > MaxText:
		return n, false, fmt.Errorf("text is %d characters; keep it under %d", len(text), MaxText)
	case !ValidKind(in.Kind):
		return n, false, fmt.Errorf("kind must be one of %s", strings.Join(Kinds, ", "))
	}
	scope := in.Scope
	if scope == "" {
		scope = "swarm"
	}
	if scope != "swarm" && scope != "repo" {
		return n, false, errors.New("scope must be swarm or repo")
	}
	ix := Open(home)
	err = ix.Update(func(st *State) error {
		prune(st, now)
		written := 0
		key := Normalize(text)
		for id, x := range st.Notes {
			if x.SessionID == s.ID {
				written++
			}
			if x.Repo == s.Repo && x.Live(now) && Normalize(x.Text) == key {
				merged = true
				n = x
				if x.SessionID != s.ID {
					n = x.Voted("confirm", now)
					st.Notes[id] = n
					st.Votes = append(st.Votes, Vote{NoteID: x.ClientID, Vote: "confirm", SessionID: s.ID})
				}
				return nil
			}
		}
		if written >= MaxWritesPerSession {
			return fmt.Errorf("this session already wrote %d notes: keep notes for real discoveries", written)
		}
		n = Note{ClientID: newID(), Repo: s.Repo, Swarm: s.Swarm, Kind: in.Kind, Text: text,
			Files: cleanFiles(in.Files), Commit: s.Commit, Branch: s.Branch, Scope: scope, Agent: s.Agent,
			SessionID: s.ID, Status: "active", CreatedAt: now, ExpiresAt: Expiry(scope, now)}
		st.Notes[n.ClientID] = n
		return nil
	})
	return n, merged, err
}

func cleanFiles(fs []string) []string {
	var out []string
	for _, f := range fs {
		if f = strings.TrimSpace(f); f != "" && len(out) < 20 {
			out = append(out, clean(f))
		}
	}
	return out
}

// Normalize is a note's text for spotting duplicates: lower case, letters and
// digits, single spaces (the server's normalizeForDedupe).
func Normalize(s string) string {
	return strings.Join(strings.FieldsFunc(strings.ToLower(s), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_'
	}), " ")
}

// SearchLocal ranks a repository's live notes by words and files shared with
// the query, best first (at most 10). Refuted and expired notes are left out.
func SearchLocal(home, repo, query string, files []string, now time.Time) []Note {
	ns, err := Open(home).Notes(repo)
	if err != nil {
		return nil
	}
	q := tokens(query) // files count by path, not as words
	type scored struct {
		n     Note
		score float64
	}
	var out []scored
	for _, n := range ns {
		if !n.Live(now) {
			continue
		}
		sc := fileScore(n.Files, files) + 0.4*wordScore(tokens(n.Text+" "+strings.Join(n.Files, " ")), q)
		if sc > 0 {
			out = append(out, scored{n, sc})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].score > out[j].score })
	var res []Note
	for i, s := range out {
		if i == 10 {
			break
		}
		res = append(res, s.n)
	}
	return res
}

// VoteLocal applies a session's vote to a note in the index and queues it for
// the server.
func VoteLocal(home, id, vote, reason string, s Session, now time.Time) (Note, error) {
	if vote != "confirm" && vote != "refute" {
		return Note{}, errors.New("vote must be confirm or refute")
	}
	var out Note
	err := Open(home).Update(func(st *State) error {
		n, ok := find(st, id)
		if !ok {
			return fmt.Errorf("no note %q here (criteria note list shows them)", id)
		}
		out = n.Voted(vote, now)
		st.Notes[n.ClientID] = out
		st.Votes = append(st.Votes, Vote{NoteID: n.ClientID, Vote: vote, Reason: reason, SessionID: s.ID})
		return nil
	})
	return out, err
}

// Line is a note in one line, for search results and lists.
func Line(n Note, now time.Time) string {
	status := ""
	if n.Status != "active" {
		status = " [" + n.Status + "]"
	}
	files := ""
	if len(n.Files) > 0 {
		files = " (files: " + strings.Join(n.Files, ", ") + ")"
	}
	return fmt.Sprintf("[%s] %s%s · +%d/-%d · %s · id %s%s", n.Kind, oneLine(n.Text), files,
		n.Confirmations, n.Refutations, ago(now.Sub(n.CreatedAt)), n.ClientID, status)
}
