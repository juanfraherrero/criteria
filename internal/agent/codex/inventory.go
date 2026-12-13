package codex

import (
	"encoding/json"
	"slices"
	"sort"
	"time"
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
	server := connectAppServer(4 * time.Second)
	if server == nil {
		return result
	}
	defer server.Close()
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
	if server.call("skills/list", map[string]any{"cwds": []string{cwd}}, &listing) {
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
		if !server.call("mcpServerStatus/list", params, &page) {
			break
		}
		for _, mcp := range page.Data {
			if mcp.RuntimeStatus == "connected" {
				names = append(names, mcp.Name)
			}
			if mcp.RuntimeStatus == "" {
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
