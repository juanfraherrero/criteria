package notes

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/lock"
)

// activeFor: a session not seen for this long isn't looked up by directory.
const activeFor = 12 * time.Hour

// keepSessions: session files older than this are deleted.
const keepSessions = 3 * 24 * time.Hour

const maxFiles = 50
const maxIntent = 500

// Session is what the hooks know about one live session: enough to score
// notes against it and to remember what it was shown.
type Session struct {
	ID        string              `json:"id"` // the agent's session_id
	Agent     string              `json:"agent"`
	Repo      string              `json:"repo,omitempty"`
	Swarm     string              `json:"swarm,omitempty"`
	Branch    string              `json:"branch,omitempty"`
	Commit    string              `json:"commit,omitempty"`
	Cwd       string              `json:"cwd,omitempty"`
	Intent    string              `json:"intent,omitempty"` // the first prompt
	Files     []string            `json:"files,omitempty"`  // touched by its tools, newest last
	Delivered map[string][]string `json:"delivered,omitempty"`
	StartedAt time.Time           `json:"startedAt"`
	LastSeen  time.Time           `json:"lastSeen"`
}

// Hook is what one hook call tells about its session.
type Hook struct {
	Event, SessionID, AgentID, Agent, Cwd string
	Repo, Branch, Commit                  string
	Prompt                                string
	ToolInput                             json.RawMessage
}

func sessionsDir(home string) string { return filepath.Join(home, "notes", "sessions") }

func sessionPath(home, id string) string {
	sum := sha1.Sum([]byte(id))
	return filepath.Join(sessionsDir(home), hex.EncodeToString(sum[:10])+".json")
}

func loadSession(path string) (Session, error) {
	var s Session
	b, err := os.ReadFile(path)
	if err != nil {
		return s, err
	}
	err = json.Unmarshal(b, &s)
	return s, err
}

// LoadSession reads a session by id.
func LoadSession(home, id string) (Session, bool) {
	s, err := loadSession(sessionPath(home, id))
	return s, err == nil && s.ID != ""
}

// TouchSession updates a session's state from a hook and returns it.
func TouchSession(home string, h Hook, now time.Time) (Session, error) {
	if h.SessionID == "" {
		return Session{}, errors.New("notes: hook without session_id")
	}
	if err := os.MkdirAll(sessionsDir(home), 0o700); err != nil {
		return Session{}, err
	}
	path := sessionPath(home, h.SessionID)
	var out Session
	err := lock.With(path, lockWait, func() error {
		s, err := loadSession(path)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			s = Session{} // damaged: start over
		}
		if s.ID == "" {
			s = Session{ID: h.SessionID, StartedAt: now}
		}
		s.LastSeen = now
		if h.Agent != "" {
			s.Agent = h.Agent
		}
		if s.Cwd == "" && h.Cwd != "" {
			s.Cwd = filepath.Clean(h.Cwd)
		}
		if h.Repo != "" {
			s.Repo, s.Branch, s.Commit = h.Repo, h.Branch, h.Commit
		}
		if sw := strings.TrimSpace(os.Getenv("CRITERIA_SWARM")); sw != "" {
			s.Swarm = sw
		}
		if h.Event == "UserPromptSubmit" && s.Intent == "" {
			if p := strings.TrimSpace(h.Prompt); p != "" && !strings.HasPrefix(p, "<") {
				s.Intent = clipText(p, maxIntent)
			}
		}
		for _, f := range filesOf(h.ToolInput, s.Cwd) {
			s.Files = appendFile(s.Files, f)
		}
		out = s
		return writeJSON(path, s)
	})
	if h.Event == "SessionStart" {
		pruneSessions(home, now)
	}
	return out, err
}

// saveDelivered records what a session's context (agentID, "" for the main
// one) was shown.
func saveDelivered(home, id, agentID string, noteIDs []string) error {
	path := sessionPath(home, id)
	return lock.With(path, lockWait, func() error {
		s, err := loadSession(path)
		if err != nil {
			return err
		}
		if s.Delivered == nil {
			s.Delivered = map[string][]string{}
		}
		s.Delivered[agentID] = append(s.Delivered[agentID], noteIDs...)
		return writeJSON(path, s)
	})
}

// FindSession is the session the tools act for: CRITERIA_SESSION_ID, or the
// most recently active session whose directory contains cwd (or is inside it).
func FindSession(home, cwd string, now time.Time) (Session, bool) {
	if id := strings.TrimSpace(os.Getenv("CRITERIA_SESSION_ID")); id != "" {
		return LoadSession(home, id)
	}
	entries, err := os.ReadDir(sessionsDir(home))
	if err != nil {
		return Session{}, false
	}
	cwd = filepath.Clean(cwd)
	var best Session
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		s, err := loadSession(filepath.Join(sessionsDir(home), e.Name()))
		if err != nil || s.ID == "" || s.Cwd == "" || now.Sub(s.LastSeen) > activeFor {
			continue
		}
		if !within(cwd, s.Cwd) && !within(s.Cwd, cwd) {
			continue
		}
		if s.LastSeen.After(best.LastSeen) {
			best = s
		}
	}
	return best, best.ID != ""
}

// within: dir is base or below it.
func within(dir, base string) bool {
	rel, err := filepath.Rel(base, dir)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func pruneSessions(home string, now time.Time) {
	entries, _ := os.ReadDir(sessionsDir(home))
	for _, e := range entries {
		if info, err := e.Info(); err == nil && now.Sub(info.ModTime()) > keepSessions {
			os.Remove(filepath.Join(sessionsDir(home), e.Name()))
		}
	}
}

// filesOf: the paths a tool call names (file_path, path, notebook_path),
// relative to the session's directory when inside it.
func filesOf(input json.RawMessage, cwd string) []string {
	if len(input) == 0 {
		return nil
	}
	var in map[string]any
	if json.Unmarshal(input, &in) != nil {
		return nil
	}
	var out []string
	for _, k := range []string{"file_path", "path", "notebook_path"} {
		p, ok := in[k].(string)
		if !ok || strings.TrimSpace(p) == "" {
			continue
		}
		out = append(out, relativeTo(cwd, p))
	}
	return out
}

func appendFile(files []string, f string) []string {
	for i, x := range files {
		if x == f {
			files = append(files[:i], files[i+1:]...)
			break
		}
	}
	files = append(files, f)
	if len(files) > maxFiles {
		files = files[len(files)-maxFiles:]
	}
	return files
}

func clipText(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := n
	for cut > 0 && s[cut]&0xC0 == 0x80 {
		cut--
	}
	return s[:cut]
}

// relativeTo: p relative to dir when inside it, with forward slashes.
// Compared as slash paths, so it works the same for `C:\x` and `/x` styles.
func relativeTo(dir, p string) string {
	p = filepath.ToSlash(p)
	d := strings.TrimSuffix(filepath.ToSlash(dir), "/")
	if d != "" && len(p) > len(d) && p[len(d)] == '/' && strings.EqualFold(p[:len(d)], d) {
		return p[len(d)+1:]
	}
	return p
}
