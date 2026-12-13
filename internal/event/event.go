// Package event turns what a coding agent sends a hook into a Record, the one
// shape Criteria stores for hooks, transcript lines, turn records and usage.
package event

import (
	"github.com/juanfraherrero/criteria/internal/gitref"

	"encoding/json"
	"errors"
	"os"
	"strings"
	"time"
)

const (
	KindHook       = "hook"
	KindTranscript = "transcript"
	KindTurn       = "turn"  // a Codex turn record (internal/agent/codex)
	KindUsage      = "usage" // a Codex app server thread cost
)

// Eval says this session replays session Of, with ("with") or without
// ("without") Criteria's advice.
type Eval struct {
	Of   string `json:"of"`
	Side string `json:"side"`
}

// EvalFromEnv reads CRITERIA_EVAL_OF and CRITERIA_EVAL_SIDE: nil unless both are
// set and the side is with or without.
func EvalFromEnv() *Eval {
	of, side := strings.TrimSpace(os.Getenv("CRITERIA_EVAL_OF")), strings.TrimSpace(os.Getenv("CRITERIA_EVAL_SIDE"))
	if of == "" || (side != "with" && side != "without") {
		return nil
	}
	if r := []rune(of); len(r) > 200 {
		of = string(r[:200])
	}
	return &Eval{Of: of, Side: side}
}

// Record is one stored row. The raw payload or line is kept whole, so nothing
// the agent sent is lost before a backend decides what to keep.
type Record struct {
	// Seq is assigned by the spool when the record is written: increasing per
	// installation, it is the record's identity on the server, so a resend
	// stores nothing twice. Records spooled before it existed have none (0).
	Seq        int64  `json:"seq,omitempty"`
	Kind       string `json:"kind"`
	Agent      string `json:"agent"`
	ReceivedAt string `json:"received_at"`
	Host       string `json:"host,omitempty"`

	SessionID      string `json:"session_id,omitempty"`
	Event          string `json:"event,omitempty"`
	ToolName       string `json:"tool_name,omitempty"`
	ToolUseID      string `json:"tool_use_id,omitempty"`
	AgentID        string `json:"agent_id,omitempty"` // subagent
	Cwd            string `json:"cwd,omitempty"`
	TranscriptPath string `json:"transcript_path,omitempty"`
	// Git is where Cwd stood in git when the hook ran (SessionStart and
	// UserPromptSubmit only): how the server links sessions to pull requests.
	Git *gitref.Ref `json:"git,omitempty"`
	// Eval marks a session replayed for an evaluation (SessionStart and
	// UserPromptSubmit only, from CRITERIA_EVAL_OF and CRITERIA_EVAL_SIDE).
	Eval *Eval `json:"eval,omitempty"`

	// Payload is the original hook JSON, a turn record or a usage snapshot.
	Payload json.RawMessage `json:"payload,omitempty"`
	// Source is the transcript file and Line one of its lines (kind "transcript").
	Source string          `json:"source,omitempty"`
	Line   json.RawMessage `json:"line,omitempty"`
}

// hookInput holds the stdin fields every agent's hooks share (Claude Code's
// names; Codex sends the same ones, see internal/agent).
type hookInput struct {
	SessionID      string `json:"session_id"`
	HookEventName  string `json:"hook_event_name"`
	ToolName       string `json:"tool_name"`
	ToolUseID      string `json:"tool_use_id"`
	AgentID        string `json:"agent_id"`
	Cwd            string `json:"cwd"`
	TranscriptPath string `json:"transcript_path"`
}

// FromHook builds the Record of one hook call from its stdin.
func FromHook(raw []byte, agentName string, now time.Time) (Record, error) {
	if !json.Valid(raw) {
		return Record{}, errors.New("hook input is not JSON")
	}
	var in hookInput
	if err := json.Unmarshal(raw, &in); err != nil {
		return Record{}, err
	}
	if in.HookEventName == "" {
		return Record{}, errors.New("hook input has no hook_event_name")
	}
	host, _ := os.Hostname()
	return Record{
		Kind:           KindHook,
		Agent:          agentName,
		ReceivedAt:     now.UTC().Format(time.RFC3339Nano),
		Host:           host,
		SessionID:      in.SessionID,
		Event:          in.HookEventName,
		ToolName:       in.ToolName,
		ToolUseID:      in.ToolUseID,
		AgentID:        in.AgentID,
		Cwd:            in.Cwd,
		TranscriptPath: in.TranscriptPath,
		Payload:        json.RawMessage(raw),
	}, nil
}

// TranscriptLine builds the Record of one transcript line. A line that isn't
// valid JSON is kept as a JSON string rather than dropped.
func TranscriptLine(hook Record, source, agentID string, line []byte, now time.Time) Record {
	l := json.RawMessage(line)
	if !json.Valid(line) {
		l, _ = json.Marshal(string(line))
	}
	return Record{
		Kind:       KindTranscript,
		Agent:      hook.Agent,
		ReceivedAt: now.UTC().Format(time.RFC3339Nano),
		Host:       hook.Host,
		SessionID:  hook.SessionID,
		Event:      hook.Event,
		AgentID:    agentID,
		Cwd:        hook.Cwd,
		Source:     source,
		Line:       l,
	}
}

// TurnRecord builds the Record of a Codex turn record the hook just wrote.
func TurnRecord(hook Record, turn map[string]any, now time.Time) (Record, error) {
	b, err := json.Marshal(turn)
	if err != nil {
		return Record{}, err
	}
	return Record{
		Kind:       KindTurn,
		Agent:      hook.Agent,
		ReceivedAt: now.UTC().Format(time.RFC3339Nano),
		Host:       hook.Host,
		SessionID:  hook.SessionID,
		Event:      hook.Event,
		Cwd:        hook.Cwd,
		Payload:    b,
	}, nil
}
