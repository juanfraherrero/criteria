package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/juanfraherrero/criteria/internal/advise"
	"github.com/juanfraherrero/criteria/internal/agent"
	"github.com/juanfraherrero/criteria/internal/agent/codex"
	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/event"
	"github.com/juanfraherrero/criteria/internal/gitref"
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
//     the UserPromptSubmit advice of Claude and Codex: one JSON object, or nothing;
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
	// (both hooks are sync, so git runs before the agent goes on). A
	// subagent's hooks carry its own cwd, often a worktree on its own branch:
	// its start and stop say which branch its work belongs to, so the server
	// can link that subagent alone to the branch's pull request.
	if rec.Event == "SessionStart" || rec.Event == "UserPromptSubmit" ||
		rec.Event == "SubagentStart" || rec.Event == "SubagentStop" {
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
	if rec.Event == "UserPromptSubmit" && (a.Name() == "claude" || a.Name() == "codex") {
		advisePrompt(h, rec)
	}
	return 0
}

// advisePrompt asks the server what the agent should know about this prompt and
// prints it as additional context, in the agent's own format (Claude and Codex
// share the hookSpecificOutput shape; Codex docs: learn.chatgpt.com/docs/hooks). The record is already spooled; any problem
// means the prompt goes on without advice.
func advisePrompt(h string, rec event.Record) {
	if !advise.Enabled() {
		return
	}
	cfg, err := config.Load(h)
	if err != nil || !cfg.Sends() {
		logError(h, err)
		return
	}
	var in struct {
		Prompt string `json:"prompt"`
	}
	if json.Unmarshal(rec.Payload, &in) != nil || !advise.Worth(in.Prompt) {
		return
	}
	inst, err := config.InstallationID(h)
	if err != nil {
		logError(h, err)
		return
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
		return
	}
	if text != "" {
		if rec.Agent == "codex" {
			os.Stdout.Write(advise.CodexOutput(text))
		} else {
			os.Stdout.Write(advise.ClaudeOutput(text))
		}
	}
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
