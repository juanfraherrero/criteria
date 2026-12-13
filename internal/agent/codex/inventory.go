package codex

import (
	"context"
	"encoding/json"
	"net"
	"path/filepath"
	"slices"
	"sort"
	"time"

	"github.com/gorilla/websocket"
)

type inventory struct {
	Source           string   `json:"source"`
	Servers          []string `json:"connected_mcp_servers"`
	Skills           []string `json:"available_skills"`
	MCPIncomplete    bool     `json:"mcp_status_incomplete,omitempty"`
	SkillsIncomplete bool     `json:"skills_incomplete,omitempty"`
}

func sorted(names []string) []string { sort.Strings(names); return slices.Compact(names) }

// capabilities queries the same local app server that owns the submitting thread.
func capabilities(session, cwd string) inventory {
	result := inventory{Source: "codex-app-server"}
	if cwd == "" {
		return result
	}
	settings, err := (Agent{}).SettingsPath("user", "")
	if err != nil {
		return result
	}
	socket := filepath.Join(filepath.Dir(settings), "app-server-control", "app-server-control.sock")
	deadline := time.Now().Add(4 * time.Second)
	ctx, cancel := context.WithDeadline(context.Background(), deadline)
	defer cancel()
	dialer := websocket.Dialer{NetDialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}
	conn, _, err := dialer.DialContext(ctx, "ws://localhost/", nil)
	if err != nil {
		return result
	}
	defer conn.Close()
	conn.SetReadDeadline(deadline)
	conn.SetWriteDeadline(deadline)
	id := 0
	call := func(method string, params any, out any) bool {
		id++
		if conn.WriteJSON(map[string]any{"id": id, "method": method, "params": params}) != nil {
			return false
		}
		for {
			var reply struct {
				ID     int
				Result json.RawMessage
			}
			if conn.ReadJSON(&reply) != nil {
				return false
			}
			if reply.ID == id {
				return json.Unmarshal(reply.Result, out) == nil
			}
		}
	}
	var init json.RawMessage
	if !call("initialize", map[string]any{"clientInfo": map[string]string{"name": "thought", "version": "1"}}, &init) {
		return result
	}
	if conn.WriteJSON(map[string]any{"method": "initialized", "params": struct{}{}}) != nil {
		return result
	}
	var listing struct {
		Data []struct {
			Cwd    string
			Skills []struct {
				Name    string
				Enabled bool
			}
			Errors []json.RawMessage
		}
	}
	if call("skills/list", map[string]any{"cwds": []string{cwd}}, &listing) {
		for _, entry := range listing.Data {
			if entry.Cwd == cwd {
				names := []string{}
				for _, skill := range entry.Skills {
					if skill.Enabled {
						names = append(names, skill.Name)
					}
				}
				result.Skills = sorted(names)
				result.SkillsIncomplete = len(entry.Errors) > 0
				break
			}
		}
	}
	params := map[string]any{"threadId": session, "detail": "toolsAndAuthOnly"}
	names := []string{}
	for {
		var page struct {
			Data       []struct{ Name, RuntimeStatus string }
			NextCursor string
		}
		if !call("mcpServerStatus/list", params, &page) {
			break
		}
		for _, server := range page.Data {
			if server.RuntimeStatus == "connected" {
				names = append(names, server.Name)
			}
			if server.RuntimeStatus == "" {
				result.MCPIncomplete = true
			}
		}
		if page.NextCursor == "" {
			result.Servers = sorted(names)
			break
		}
		params["cursor"] = page.NextCursor
	}
	return result
}
