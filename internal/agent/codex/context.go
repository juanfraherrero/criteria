package codex

import (
	"bufio"
	"encoding/json"
	"os"
	"regexp"
	"strings"
)

type usage struct {
	Tools  []string `json:"observed_mcp_tools"`
	Skills []string `json:"observed_skills"`
}

var skillRead = regexp.MustCompile(`^\s*cat\s+(?:--\s+)?(?:"([^"$\x60]+/SKILL\.md)"|'([^']+/SKILL\.md)'|([^\s;&|<>$\x60]+/SKILL\.md))\s*$`)
var skillTag = regexp.MustCompile(`^<skill>\s*<name>([^<]+)</name>\s*<path>[^<]+/SKILL\.md</path>`)

type toolInput struct {
	Skill        string
	Path         string
	FilePath     string `json:"file_path"`
	Cmd, Command string
}

func (u *usage) observe(name string, in toolInput) {
	if strings.HasPrefix(name, "mcp__") {
		u.Tools = append(u.Tools, name)
	}
	if name == "Skill" && in.Skill != "" {
		u.Skills = append(u.Skills, in.Skill)
	}
	if name == "Read" || name == "read_file" {
		p := in.FilePath
		if p == "" {
			p = in.Path
		}
		if strings.HasSuffix(p, "/SKILL.md") {
			u.Skills = append(u.Skills, p)
		}
	}
	if name == "Bash" || name == "exec_command" {
		cmd := in.Command
		if cmd == "" {
			cmd = in.Cmd
		}
		if m := skillRead.FindStringSubmatch(cmd); m != nil {
			u.Skills = append(u.Skills, strings.Join(m[1:], ""))
		}
	}
}

type turnContext struct {
	Source       string              `json:"source"`
	Instructions []map[string]string `json:"recorded_instructions"`
	usage
}

func contextFor(h input, u usage) turnContext {
	c := turnContext{Source: "unavailable", usage: u}
	f, err := os.Open(h.TranscriptPath)
	if err != nil {
		return c
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 65536), 64<<20)
	var session, active, found bool
	var base *string
	for scanner.Scan() {
		var row struct {
			Type    string
			Payload struct {
				Type, ID, Role, Name, Namespace, Arguments string
				SessionID                                  string                 `json:"session_id"`
				TurnID                                     string                 `json:"turn_id"`
				Base                                       struct{ Text *string } `json:"base_instructions"`
				Content                                    json.RawMessage
				Invocation                                 struct{ Server, Tool string }
			}
		}
		if json.Unmarshal(scanner.Bytes(), &row) != nil {
			continue
		}
		p := row.Payload
		if row.Type == "session_meta" {
			id := p.SessionID
			if id == "" {
				id = p.ID
			}
			session = id == h.SessionID
			active = false
			if session {
				base = p.Base.Text
			}
		}
		if !session {
			continue
		}
		if row.Type == "event_msg" && p.Type == "task_started" {
			active = p.TurnID == h.TurnID
		}
		if !active {
			continue
		}
		found = true
		switch row.Type {
		case "response_item":
			switch p.Type {
			case "message":
				var parts []struct{ Text *string }
				_ = json.Unmarshal(p.Content, &parts)
				for _, part := range parts {
					if part.Text == nil {
						continue
					}
					if p.Role == "developer" || p.Role == "system" {
						c.Instructions = append(c.Instructions, map[string]string{"role": p.Role, "text": *part.Text})
					}
					if p.Role == "user" {
						if m := skillTag.FindStringSubmatch(*part.Text); m != nil {
							c.Skills = append(c.Skills, m[1])
						}
					}
				}
			case "function_call", "custom_tool_call":
				name := p.Name
				if strings.HasPrefix(p.Namespace, "mcp__") {
					name = p.Namespace + "__" + name
				}
				var args toolInput
				_ = json.Unmarshal([]byte(p.Arguments), &args)
				c.observe(name, args)
			}
		case "event_msg":
			if p.Type == "mcp_tool_call_end" && p.Invocation.Server != "" {
				c.observe("mcp__"+p.Invocation.Server+"__"+p.Invocation.Tool, toolInput{})
			}
		}
	}
	if found {
		if base != nil {
			c.Instructions = append([]map[string]string{{"role": "base", "text": *base}}, c.Instructions...)
		}
		if scanner.Err() == nil {
			c.Source = "codex-transcript"
			if c.Tools == nil {
				c.Tools = []string{}
			}
			if c.Skills == nil {
				c.Skills = []string{}
			}
		}
	}
	c.Tools = sorted(c.Tools)
	c.Skills = sorted(c.Skills)
	return c
}
