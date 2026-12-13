package store

// The spool is Criteria's outbox: hooks append here, fast and offline, and
// internal/sender sends it to the server (docs/ingest-api.md), emptying it once
// everything is acknowledged. Without a server configured it just grows, as
// before.

import (
	"bufio"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/event"
	"github.com/juanfraherrero/criteria/internal/lock"
)

// SpoolFile is the spool's name inside Criteria's home directory.
const SpoolFile = "events.jsonl"

// SeqFile holds the last seq handed out. It outlives the spool, which the
// sender empties once the server has everything.
const SeqFile = "events.seq"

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
		// Number the records, and save the counter before writing them: a crash
		// in between leaves a gap in seq, never a seq used twice (the server
		// would take a reused one for a retry and drop it).
		seqPath := filepath.Join(filepath.Dir(s.path), SeqFile)
		last, err := readSeq(seqPath)
		if err != nil {
			return err
		}
		for i := range recs {
			last++
			recs[i].Seq = last
		}
		if err := writeSeq(seqPath, last); err != nil {
			return err
		}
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

func readSeq(path string) (int64, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	return strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
}

func writeSeq(path string, n int64) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(strconv.FormatInt(n, 10)+"\n"), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
