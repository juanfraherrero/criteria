package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/advise"
	"github.com/juanfraherrero/criteria/internal/agent"
	"github.com/juanfraherrero/criteria/internal/agent/codex"
	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/event"
	"github.com/juanfraherrero/criteria/internal/gitref"
	"github.com/juanfraherrero/criteria/internal/notes"
	"github.com/juanfraherrero/criteria/internal/store"
	"github.com/juanfraherrero/criteria/internal/transcript"
)

// errorsLog collects what went wrong in hooks, which can't report it any other way.
const errorsLog = "errors.log"

// maxInput caps what a hook reads from stdin (a tool output can be large).
const maxInput = 64 << 20

// runHook handles one hook call. It must never break the agent's session:
//   - it never writes to stdout (Claude Code adds a SessionStart hook's stdout
//     to the conversation, and parses some hooks' stdout as decisions), except
//     context for Claude and Codex, as one JSON object or nothing: the prompt's
//     advice (UserPromptSubmit) and live notes (SessionStart, UserPromptSubmit,
//     PostToolUse; docs/live-notes.md);
//   - it always exits 0 (a non-zero exit is shown to the user, and exit 2 can
//     block the action);
//   - problems go to $CRITERIA_HOME/errors.log.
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
	// CRITERIA_RECORD=0: this agent run is Criteria's own (the analysis
	// harness, internal/harness): record nothing, print nothing.
	if os.Getenv("CRITERIA_RECORD") == "0" {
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
	// Where the session stands in git, when it starts and at every prompt
	// (both hooks are sync, so git runs before the agent goes on).
	if rec.Event == "SessionStart" || rec.Event == "UserPromptSubmit" {
		if ref := gitref.Read(rec.Cwd); !ref.Empty() {
			rec.Git = &ref
		}
	}
	// Which side of an eval replay this session is (CRITERIA_EVAL_OF/SIDE).
	if rec.Event == "SessionStart" || rec.Event == "UserPromptSubmit" {
		rec.Eval = event.EvalFromEnv()
	}
	recs := []event.Record{rec}

	// After events that write to the transcript, store its new lines too.
	if a.TranscriptEvents()[rec.Event] && rec.TranscriptPath != "" {
		files, err := transcript.ReadSession(filepath.Join(h, "state"), rec.TranscriptPath)
		if err != nil {
			logError(h, err)
		}
		for _, f := range files {
			for _, l := range f.Lines {
				recs = append(recs, event.TranscriptLine(rec, f.Path, f.AgentID, l, now))
			}
		}
	}

	// The spool is the outbox: written here, fast and offline; sent to the
	// server by `criteria flush`, which startSending starts in the background.
	st := store.JSONL(h)
	if err := st.Write(recs...); err != nil {
		logError(h, err)
	}
	if a.Name() == "codex" {
		turn, err := codex.RecordTurn(h, rec)
		logError(h, err)
		if turn != nil {
			tr, err := event.TurnRecord(rec, turn, now)
			if err == nil {
				err = st.Write(tr)
			}
			logError(h, err)
		}
	}
	startSending(h, rec)
	if a.Name() != "claude" && a.Name() != "codex" {
		return 0
	}
	var parts []string
	if rec.Event == "UserPromptSubmit" {
		if text := advisePrompt(h, rec); text != "" {
			parts = append(parts, text)
		}
	}
	if text := liveNotes(h, rec, now); text != "" {
		parts = append(parts, text)
	}
	if len(parts) > 0 {
		os.Stdout.Write(advise.ContextOutput(rec.Event, strings.Join(parts, "\n\n")))
	}
	return 0
}

// liveNotes keeps the session's state for live notes and returns what to add
// to its context: the tools' instructions at SessionStart, and notes from
// parallel sessions relevant to it. Local files only: no network.
func liveNotes(h string, rec event.Record, now time.Time) string {
	if !notes.Enabled() || rec.SessionID == "" {
		return ""
	}
	if rec.Event != "SessionStart" && rec.Event != "UserPromptSubmit" && rec.Event != "PostToolUse" {
		return ""
	}
	var in struct {
		Prompt    string          `json:"prompt"`
		ToolInput json.RawMessage `json:"tool_input"`
	}
	_ = json.Unmarshal(rec.Payload, &in)
	hook := notes.Hook{Event: rec.Event, SessionID: rec.SessionID, AgentID: rec.AgentID, Agent: rec.Agent,
		Cwd: rec.Cwd, Prompt: in.Prompt, ToolInput: in.ToolInput}
	if rec.Git != nil {
		hook.Repo, hook.Branch, hook.Commit = rec.Git.Repo, rec.Git.Branch, rec.Git.Commit
	}
	s, err := notes.TouchSession(h, hook, now)
	if err != nil || s.Repo == "" {
		logError(h, err)
		return ""
	}
	delivered, err := notes.Deliver(h, rec.SessionID, rec.AgentID, now, nil)
	logError(h, err)
	if rec.Event == "SessionStart" {
		return strings.TrimSpace(notes.Instructions(s.Repo) + "\n\n" + delivered)
	}
	return delivered
}

// advisePrompt asks the server what the agent should know about this prompt;
// runHook prints it as additional context (Claude and Codex share the
// hookSpecificOutput shape; Codex docs: learn.chatgpt.com/docs/hooks). The
// record is already spooled; any problem means the prompt goes on without advice.
func advisePrompt(h string, rec event.Record) string {
	if !advise.Enabled() {
		return ""
	}
	cfg, err := config.Load(h)
	if err != nil || !cfg.Sends() {
		logError(h, err)
		return ""
	}
	var in struct {
		Prompt string `json:"prompt"`
	}
	if json.Unmarshal(rec.Payload, &in) != nil || !advise.Worth(in.Prompt) {
		return ""
	}
	inst, err := config.InstallationID(h)
	if err != nil {
		logError(h, err)
		return ""
	}
	var ref gitref.Ref
	if rec.Git != nil {
		ref = *rec.Git
	}
	req := advise.Request{
		InstallationID: inst, Agent: rec.Agent, SessionID: rec.SessionID,
		Cwd: rec.Cwd, Repo: ref.Repo, Branch: ref.Branch, Prompt: in.Prompt, Mode: advise.Mode(),
	}
	if rec.Eval != nil {
		req.Eval = &advise.Eval{Of: rec.Eval.Of, Side: rec.Eval.Side}
	}
	text, err := advise.Ask(context.Background(), nil, cfg, req)
	if err != nil {
		logError(h, err)
		return ""
	}
	return text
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
