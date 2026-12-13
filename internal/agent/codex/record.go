package codex

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/juanfraherrero/criteria/internal/event"
	"github.com/juanfraherrero/criteria/internal/lock"
)

type input struct {
	SessionID      string    `json:"session_id"`
	TurnID         string    `json:"turn_id"`
	TranscriptPath string    `json:"transcript_path"`
	ToolInput      toolInput `json:"tool_input"`
	Prompt         *string
	Model          *string
	Answer         *string `json:"last_assistant_message"`
}

func eventID(parts ...any) string {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	_ = e.Encode(parts)
	return fmt.Sprintf("%x", sha256.Sum256(bytes.TrimSuffix(b.Bytes(), []byte{'\n'})))
}

func writeJSON(path string, v any) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".turn-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(v)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}

// RecordTurn stores the two versioned draft schemas. Retries reuse the first
// snapshot for a given ID. Raw hook and transcript records stay in the spool.
// It returns the turn record it wrote, if any (a prompt or an answer, not the
// usage file), so the hook can spool it for the server too.
func RecordTurn(home string, r event.Record) (written map[string]any, err error) {
	err = recordTurn(home, r, &written)
	return written, err
}

func recordTurn(home string, r event.Record, written *map[string]any) error {
	switch r.Event {
	case "UserPromptSubmit", "PostToolUse", "Stop":
	default:
		return nil
	}
	var h input
	if err := json.Unmarshal(r.Payload, &h); err != nil {
		return err
	}
	if h.SessionID == "" || h.TurnID == "" {
		return errors.New("Codex hook missing session_id or turn_id")
	}
	id := eventID("codex", h.SessionID, h.TurnID)
	dir := filepath.Join(home, "turns", id)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	return lock.With(filepath.Join(dir, "turn"), 5*time.Second, func() error {
		prompt := filepath.Join(dir, "prompt-submitted.v2.json")
		usagePath := filepath.Join(dir, "usage.json")
		payload := map[string]any{"event_id": id, "harness": "codex", "session_id": h.SessionID, "submission_id": h.TurnID, "received_at": r.ReceivedAt}
		if r.Event == "UserPromptSubmit" {
			if h.Prompt == nil {
				return errors.New("Codex submission missing prompt")
			}
			b, err := os.ReadFile(prompt)
			if err == nil {
				var prev struct{ Hook input }
				if err := json.Unmarshal(b, &prev); err != nil {
					return err
				}
				if prev.Hook.Prompt == nil || *prev.Hook.Prompt != *h.Prompt {
					return errors.New("conflicting Codex prompts for one turn")
				}
				return nil
			}
			if !os.IsNotExist(err) {
				return err
			}
			payload["hook"] = r.Payload
			payload["model"] = h.Model
			payload["capabilities"] = capabilities(h.SessionID, r.Cwd)
			if err := writeJSON(prompt, payload); err != nil {
				return err
			}
			*written = payload
			return nil
		}
		var u usage
		b, err := os.ReadFile(usagePath)
		if err == nil {
			if err := json.Unmarshal(b, &u); err != nil {
				return err
			}
		} else if !os.IsNotExist(err) {
			return err
		}
		switch r.Event {
		case "PostToolUse":
			u.observe(r.ToolName, h.ToolInput)
			u.Tools = sorted(u.Tools)
			u.Skills = sorted(u.Skills)
			return writeJSON(usagePath, u)
		case "Stop":
			if _, err := os.Stat(prompt); err != nil {
				return fmt.Errorf("finding parent prompt: %w", err)
			}
			answerID := eventID(id, "Stop", h.Answer)
			path := filepath.Join(dir, "prompt-answer.v1."+answerID+".json")
			if _, err := os.Stat(path); err == nil {
				return nil
			} else if !os.IsNotExist(err) {
				return err
			}
			payload["event_id"] = answerID
			payload["parent_id"] = id
			payload["answer"] = h.Answer
			payload["context"] = contextFor(h, u)
			if err := writeJSON(path, payload); err != nil {
				return err
			}
			*written = payload
			return nil
		}
		return nil
	})
}
