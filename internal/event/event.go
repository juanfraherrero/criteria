// Package event turns what a coding agent sends a hook into a Record, the one
// shape thought stores: either a hook event (kind "hook") or a line of the
// session transcript (kind "transcript").
package event

import (
	"encoding/json"
	"errors"
	"os"
	"time"
)

const (
	KindHook       = "hook"
	KindTranscript = "transcript"
)

// Record is one stored row. The raw payload or line is kept whole, so nothing
// the agent sent is lost before a backend decides what to keep.
type Record struct {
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
	// AgentTranscriptPath is a subagent's own transcript (Codex SubagentStop).
	AgentTranscriptPath string `json:"agent_transcript_path,omitempty"`

	// Payload is the hook's stdin JSON, as received (kind "hook").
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
	// Codex SubagentStop: the subagent's own transcript.
	AgentTranscriptPath string `json:"agent_transcript_path"`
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
		Kind:                KindHook,
		Agent:               agentName,
		ReceivedAt:          now.UTC().Format(time.RFC3339Nano),
		Host:                host,
		SessionID:           in.SessionID,
		Event:               in.HookEventName,
		ToolName:            in.ToolName,
		ToolUseID:           in.ToolUseID,
		AgentID:             in.AgentID,
		Cwd:                 in.Cwd,
		TranscriptPath:      in.TranscriptPath,
		AgentTranscriptPath: in.AgentTranscriptPath,
		Payload:             json.RawMessage(raw),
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
