package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/notes"
)

// `criteria mcp`: a Model Context Protocol server on stdio with the live-notes
// tools (docs/live-notes.md). JSON-RPC 2.0, one message per line. The agent
// starts it per session; it finds its session through the hooks' state.

const mcpProtocol = "2025-06-18"

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

var noteTools = []map[string]any{
	{
		"name":        "criteria_note_write",
		"description": "Share a discovery with the other agents working on this repository right now: something non-obvious that would have saved them time (a command that fails and its fix, an environment quirk, a wrong assumption about the code). One or two concrete sentences; never progress reports.",
		"inputSchema": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"text":  map[string]any{"type": "string", "description": "the discovery, at most 600 characters"},
				"kind":  map[string]any{"type": "string", "enum": notes.Kinds, "description": "pitfall: this fails; fix: how to fix it; fact: about the environment or code; warning: be careful with"},
				"files": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "repository paths it is about"},
				"scope": map[string]any{"type": "string", "enum": []string{"swarm", "repo"}, "description": "swarm (default): for the agents working now; repo: worth keeping for two weeks"},
			},
			"required": []string{"text", "kind"},
		},
	},
	{
		"name":        "criteria_note_search",
		"description": "Find notes other agents wrote about a topic or files of this repository, before digging into something unfamiliar.",
		"inputSchema": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"query": map[string]any{"type": "string"},
				"files": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
			},
			"required": []string{"query"},
		},
	},
	{
		"name":        "criteria_note_vote",
		"description": "Say whether a note you were shown helped (confirm) or turned out wrong (refute). Confirmed notes live longer; refuted ones stop being shown.",
		"inputSchema": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"id":     map[string]any{"type": "string"},
				"vote":   map[string]any{"type": "string", "enum": []string{"confirm", "refute"}},
				"reason": map[string]any{"type": "string"},
			},
			"required": []string{"id", "vote"},
		},
	},
}

func runMCP(args []string) error {
	h, err := home()
	if err != nil {
		return err
	}
	cwd, _ := os.Getwd()
	return serveMCP(os.Stdin, os.Stdout, h, cwd)
}

// serveMCP answers JSON-RPC requests from in until it ends.
func serveMCP(in io.Reader, out io.Writer, h, cwd string) error {
	sc := bufio.NewScanner(in)
	sc.Buffer(make([]byte, 64*1024), 8<<20)
	enc := json.NewEncoder(out)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var req rpcRequest
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			enc.Encode(map[string]any{"jsonrpc": "2.0", "id": nil, "error": rpcError{-32700, "parse error"}})
			continue
		}
		if len(req.ID) == 0 || string(req.ID) == "null" {
			continue // a notification: no answer
		}
		result, rerr := handleMCP(req, h, cwd)
		msg := map[string]any{"jsonrpc": "2.0", "id": req.ID}
		if rerr != nil {
			msg["error"] = rerr
		} else {
			msg["result"] = result
		}
		if err := enc.Encode(msg); err != nil {
			return err
		}
	}
	return sc.Err()
}

func handleMCP(req rpcRequest, h, cwd string) (any, *rpcError) {
	switch req.Method {
	case "initialize":
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(req.Params, &p)
		v := p.ProtocolVersion
		if v == "" {
			v = mcpProtocol
		}
		return map[string]any{
			"protocolVersion": v,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "criteria", "version": version},
			"instructions":    "Live notes: share discoveries with the other agents working on this repository, and read theirs.",
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": noteTools}, nil
	case "tools/call":
		var p struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return nil, &rpcError{-32602, "invalid params"}
		}
		text, err := callNoteTool(p.Name, p.Arguments, h, cwd)
		if err != nil {
			return toolResult(err.Error(), true), nil
		}
		return toolResult(text, false), nil
	}
	return nil, &rpcError{-32601, "method not found: " + req.Method}
}

func toolResult(text string, isErr bool) map[string]any {
	return map[string]any{"content": []map[string]any{{"type": "text", "text": text}}, "isError": isErr}
}

// callNoteTool runs one tool for the session working in cwd.
func callNoteTool(name string, args json.RawMessage, h, cwd string) (string, error) {
	now := time.Now()
	s, ok := notes.FindSession(h, cwd, now)
	if !ok {
		return "", fmt.Errorf("criteria can't tell which session this is (no active session in %s): start the session after `criteria install`, or set CRITERIA_SESSION_ID", cwd)
	}
	switch name {
	case "criteria_note_write":
		var in notes.WriteInput
		if err := json.Unmarshal(args, &in); err != nil {
			return "", fmt.Errorf("invalid arguments: %v", err)
		}
		n, merged, err := notes.Write(h, s, in, now)
		if err != nil {
			return "", err
		}
		syncSoon(h)
		if merged {
			return "another agent had already written this; counted as a confirmation (id " + n.ClientID + ")", nil
		}
		return "saved and shared with the agents working on " + n.Repo + " (id " + n.ClientID + ")", nil
	case "criteria_note_search":
		var in struct {
			Query string   `json:"query"`
			Files []string `json:"files"`
		}
		if err := json.Unmarshal(args, &in); err != nil || strings.TrimSpace(in.Query) == "" {
			return "", fmt.Errorf("query is required")
		}
		found := notes.SearchLocal(h, s.Repo, in.Query, in.Files, now)
		if cfg, err := config.Load(h); err == nil && cfg.Sends() {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			remote, err := notes.SearchRemote(ctx, nil, cfg, s.Repo, in.Query, in.Files)
			cancel()
			if err == nil {
				found = mergeNotes(found, remote)
			}
		}
		if len(found) == 0 {
			return "no notes about that in " + s.Repo + " yet", nil
		}
		var b strings.Builder
		fmt.Fprintf(&b, "%d notes in %s (unverified hints from other agents):", len(found), s.Repo)
		for _, n := range found {
			b.WriteString("\n- " + notes.Line(n, now))
		}
		return b.String(), nil
	case "criteria_note_vote":
		var in struct {
			ID, Vote, Reason string
		}
		if err := json.Unmarshal(args, &in); err != nil {
			return "", fmt.Errorf("invalid arguments: %v", err)
		}
		n, err := notes.VoteLocal(h, in.ID, in.Vote, in.Reason, s, now)
		if err != nil {
			return "", err
		}
		syncSoon(h)
		return fmt.Sprintf("%s recorded for %s (+%d/-%d, %s)", in.Vote, n.ClientID, n.Confirmations, n.Refutations, n.Status), nil
	}
	return "", fmt.Errorf("unknown tool %q", name)
}

// mergeNotes adds the server's results to the local ones, without repeats.
func mergeNotes(local, remote []notes.Note) []notes.Note {
	seen := map[string]bool{}
	for _, n := range local {
		seen[n.ClientID] = true
	}
	for _, n := range remote {
		if !seen[n.ClientID] && n.Status == "active" {
			local = append(local, n)
			seen[n.ClientID] = true
		}
	}
	if len(local) > 10 {
		local = local[:10]
	}
	return local
}

// syncSoon sends what was just written in the background (criteria flush
// syncs notes after the spool).
var syncSoon = func(h string) {
	cfg, err := config.Load(h)
	if err != nil || !cfg.Sends() {
		return
	}
	logError(h, spawnFlush(""))
}
