// Package transcript reads what is new in an agent's session transcript (a
// JSONL file the agent appends to) since the last hook read it.
package transcript

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/Joaco-gavernet/thought/internal/lock"
)

// File is one transcript file with its new lines.
type File struct {
	Path    string
	AgentID string // "" for the main session, the subagent's id otherwise
	Lines   [][]byte
}

// ReadSession returns the new complete lines of a session transcript and of
// its subagents' transcripts (Claude Code keeps them in
// <transcript without .jsonl>/subagents/agent-<id>.jsonl).
func ReadSession(stateDir, transcript string) ([]File, error) {
	var out []File
	var errs []error
	lines, err := Read(stateDir, transcript)
	if err != nil {
		errs = append(errs, err)
	} else if len(lines) > 0 {
		out = append(out, File{Path: transcript, Lines: lines})
	}
	subdir := filepath.Join(strings.TrimSuffix(transcript, ".jsonl"), "subagents")
	entries, _ := os.ReadDir(subdir)
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".jsonl") {
			continue
		}
		p := filepath.Join(subdir, e.Name())
		lines, err := Read(stateDir, p)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		if len(lines) > 0 {
			id := strings.TrimSuffix(strings.TrimPrefix(e.Name(), "agent-"), ".jsonl")
			out = append(out, File{Path: p, AgentID: id, Lines: lines})
		}
	}
	return out, errors.Join(errs...)
}

// Read returns the complete lines added to path since the previous Read, and
// remembers how far it got in stateDir. A last line without its newline yet is
// left for the next Read. If the file shrank (rewritten), it starts over.
//
// The offset is saved when Read returns, before the caller stores the lines:
// a crash in between loses those lines rather than storing them twice.
func Read(stateDir, path string) ([][]byte, error) {
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		return nil, err
	}
	// One offset per file, however the path was written (hooks send it as
	// the agent wrote it, ReadSession builds it).
	if abs, err := filepath.Abs(path); err == nil {
		path = abs
	}
	sum := sha256.Sum256([]byte(path))
	state := filepath.Join(stateDir, hex.EncodeToString(sum[:12])+".offset")

	var lines [][]byte
	err := lock.With(state, 10*time.Second, func() error {
		offset := readOffset(state)
		f, err := os.Open(path)
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil {
			return err
		}
		if st.Size() < offset {
			offset = 0
		}
		if st.Size() == offset {
			return nil
		}
		buf := make([]byte, st.Size()-offset)
		if _, err := f.ReadAt(buf, offset); err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		end := bytes.LastIndexByte(buf, '\n')
		if end < 0 {
			return nil
		}
		for _, l := range bytes.Split(buf[:end], []byte{'\n'}) {
			l = bytes.TrimRight(l, "\r")
			if len(bytes.TrimSpace(l)) > 0 {
				lines = append(lines, append([]byte(nil), l...))
			}
		}
		return os.WriteFile(state, []byte(strconv.FormatInt(offset+int64(end)+1, 10)), 0o600)
	})
	return lines, err
}

func readOffset(state string) int64 {
	b, err := os.ReadFile(state)
	if err != nil {
		return 0
	}
	n, err := strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
	if err != nil || n < 0 {
		return 0
	}
	return n
}
