package store

// TODO(db): this JSONL spool is temporary. Delete this file (and its use in
// cmd/thought/hook.go) once records are written to Postgres (postgres.go).

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"time"

	"github.com/Joaco-gavernet/thought/internal/event"
	"github.com/Joaco-gavernet/thought/internal/lock"
)

// SpoolFile is the spool's name inside thought's home directory.
const SpoolFile = "events.jsonl"

type jsonl struct{ path string }

// JSONL appends records, one JSON object per line, to dir/events.jsonl.
func JSONL(dir string) Store { return jsonl{path: filepath.Join(dir, SpoolFile)} }

func (s jsonl) Write(recs ...event.Record) error {
	if len(recs) == 0 {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	// Hooks of one session run in parallel: one writer at a time keeps every
	// line whole.
	return lock.With(s.path, 10*time.Second, func() error {
		f, err := os.OpenFile(s.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		w := bufio.NewWriter(f)
		enc := json.NewEncoder(w)
		enc.SetEscapeHTML(false)
		for _, r := range recs {
			if err := enc.Encode(r); err != nil {
				f.Close()
				return err
			}
		}
		if err := w.Flush(); err != nil {
			f.Close()
			return err
		}
		return f.Close()
	})
}
