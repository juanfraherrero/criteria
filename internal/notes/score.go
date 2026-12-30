package notes

import (
	"path"
	"strings"
	"time"
	"unicode"
)

// Threshold: a note scoring this much against a session is pushed to it;
// below, it waits for criteria_note_search.
const Threshold = 0.5

// concurrency: a swarm note written up to this long before a session started
// still counts as written "while it was active" (the swarm started together).
const concurrency = 2 * time.Hour

// Score is how relevant a note is to a live session, from what the hooks know
// locally (docs/live-notes.md, "Who gets a note"). 0 for notes that can't go
// to it at all: another repository, refuted or expired.
func Score(n Note, s Session, now time.Time) float64 {
	if n.Repo == "" || n.Repo != s.Repo || !n.Live(now) {
		return 0
	}
	score := 0.0
	switch {
	case n.Swarm != "" && s.Swarm != "":
		if n.Swarm == s.Swarm {
			score += 0.5
		}
		// Two declared swarms that differ are not the same swarm.
	case n.Scope == "repo" || !n.CreatedAt.Before(s.StartedAt.Add(-concurrency)):
		score += 0.2
	}
	score += fileScore(n.Files, s.Files)
	score += 0.4 * wordScore(tokens(n.Text+" "+strings.Join(n.Files, " ")),
		tokens(s.Intent+" "+strings.Join(s.Files, " ")))
	if n.Kind == "pitfall" || n.Kind == "warning" {
		score += 0.05
	}
	return score
}

// fileScore: 0.4 when the session touched a file the note names, 0.2 when it
// touched one in the same directory.
func fileScore(noteFiles, touched []string) float64 {
	best := 0.0
	for _, nf := range noteFiles {
		nf = clean(nf)
		for _, tf := range touched {
			tf = clean(tf)
			if sameFile(nf, tf) {
				return 0.4
			}
			if d := path.Dir(nf); d != "." && d == path.Dir(tf) {
				best = 0.2
			}
		}
	}
	return best
}

// sameFile: equal, or one is the other with more leading directories (a
// repo-relative path against an absolute one).
func sameFile(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	return a == b || strings.HasSuffix(a, "/"+b) || strings.HasSuffix(b, "/"+a)
}

func clean(p string) string {
	return strings.TrimPrefix(path.Clean(strings.ReplaceAll(p, `\`, "/")), "./")
}

// wordScore: shared words, full at three.
func wordScore(a, b map[string]bool) float64 {
	shared := 0
	for w := range a {
		if b[w] {
			shared++
		}
	}
	if shared >= 3 {
		return 1
	}
	return float64(shared) / 3
}

// tokens are a text's meaningful words: lower case, letters and digits, at
// least two characters, stop words aside. File paths split into their parts.
func tokens(text string) map[string]bool {
	out := map[string]bool{}
	for _, w := range strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	}) {
		if len(w) >= 2 && !stop[w] {
			out[w] = true
		}
	}
	return out
}

var stop = func() map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(`a an the and or but if then else of to in on at by for with from into
		is are was were be been it its this that these those as not no do does did done can could should would
		will must may might need needs needed have has had use uses used using make makes when where what which who
		why how all any some each so than too very just also only now new add adds fix fixes please let lets get
		set our we you your they them he she my me i up out about over after before again more most other
		go ts tsx js jsx py rb rs md json yaml yml toml txt sh`) { // file extensions say little
		m[w] = true
	}
	return m
}()
