package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/Joaco-gavernet/thought/internal/agent"
	"github.com/Joaco-gavernet/thought/internal/event"
	"github.com/Joaco-gavernet/thought/internal/store"
	"github.com/Joaco-gavernet/thought/internal/transcript"
)

// errorsLog collects what went wrong in hooks, which can't report it any other way.
const errorsLog = "errors.log"

// maxInput caps what a hook reads from stdin (a tool output can be large).
const maxInput = 64 << 20

// runHook handles one hook call. It must never break the agent's session:
//   - it never writes to stdout (Claude Code adds a SessionStart hook's stdout
//     to the conversation, and parses some hooks' stdout as decisions);
//   - it always exits 0 (a non-zero exit is shown to the user, and exit 2 can
//     block the action);
//   - problems go to $THOUGHT_HOME/errors.log.
func runHook(args []string, stdin io.Reader) (code int) {
	h, herr := home()
	defer func() {
		if r := recover(); r != nil {
			logError(h, fmt.Errorf("panic: %v", r))
		}
		code = 0
	}()
	if herr != nil {
		return 0
	}
	name := "claude"
	if len(args) > 0 {
		name = args[0]
	}
	a, err := agent.Get(name)
	if err != nil {
		logError(h, err)
		return 0
	}
	raw, err := io.ReadAll(io.LimitReader(stdin, maxInput))
	if err != nil {
		logError(h, err)
		return 0
	}
	now := time.Now()
	rec, err := event.FromHook(raw, a.Name(), now)
	if err != nil {
		logError(h, err)
		return 0
	}
	recs := []event.Record{rec}

	// After events that write to the transcript, store its new lines too.
	if a.TranscriptEvents()[rec.Event] {
		state := filepath.Join(h, "state")
		var files []transcript.File
		if rec.TranscriptPath != "" {
			fs, err := transcript.ReadSession(state, rec.TranscriptPath)
			if err != nil {
				logError(h, err)
			}
			files = append(files, fs...)
		}
		if rec.AgentTranscriptPath != "" {
			lines, err := transcript.Read(state, rec.AgentTranscriptPath)
			if err != nil {
				logError(h, err)
			}
			if len(lines) > 0 {
				files = append(files, transcript.File{Path: rec.AgentTranscriptPath, AgentID: rec.AgentID, Lines: lines})
			}
		}
		for _, f := range files {
			for _, l := range f.Lines {
				recs = append(recs, event.TranscriptLine(rec, f.Path, f.AgentID, l, now))
			}
		}
	}

	// TODO(db): the JSONL spool is temporary; remove it once Postgres is in place.
	st := store.JSONL(h)
	// st, err := store.Postgres(os.Getenv("THOUGHT_DATABASE_URL"))
	// if err != nil {
	// 	logError(h, err)
	// 	return 0
	// }
	if err := st.Write(recs...); err != nil {
		logError(h, err)
	}
	return 0
}

func logError(home string, err error) {
	if home == "" || err == nil {
		return
	}
	if os.MkdirAll(home, 0o700) != nil {
		return
	}
	f, ferr := os.OpenFile(filepath.Join(home, errorsLog), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if ferr != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s %v\n", time.Now().UTC().Format(time.RFC3339), err)
}
