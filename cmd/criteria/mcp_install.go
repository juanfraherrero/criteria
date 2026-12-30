package main

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
)

// registerMCP adds `criteria mcp` to the agent with the agent's own CLI
// (`claude mcp add`, `codex mcp add`), so Criteria never edits their MCP
// config files. It removes a previous registration first: add refuses to
// overwrite. Without the agent's CLI on PATH it prints the command instead.
// Problems are reported, never fatal: hooks work without the tools.
func registerMCP(out io.Writer, agentName, scope, exe string, run func(string, ...string) error, found func(string) bool) {
	add := mcpCommand(agentName, scope, "add", exe)
	if !found(agentName) {
		fmt.Fprintf(out, "live notes: %s isn't on PATH; to give it the note tools run:\n  %s\n", agentName, strings.Join(add, " "))
		return
	}
	_ = run(agentName, mcpCommand(agentName, scope, "remove", "")[1:]...)
	if err := run(agentName, add[1:]...); err != nil {
		fmt.Fprintf(out, "live notes: couldn't register the note tools (%v); run:\n  %s\n", err, strings.Join(add, " "))
		return
	}
	fmt.Fprintf(out, "live notes: %s has the criteria_note_* tools (MCP server \"criteria\")\n", agentName)
}

// unregisterMCP removes the registration (nothing if the CLI is missing).
func unregisterMCP(out io.Writer, agentName, scope string, run func(string, ...string) error, found func(string) bool) {
	if !found(agentName) {
		return
	}
	if run(agentName, mcpCommand(agentName, scope, "remove", "")[1:]...) == nil {
		fmt.Fprintf(out, "removed the criteria MCP server from %s\n", agentName)
	}
}

func mcpCommand(agentName, scope, verb, exe string) []string {
	cmd := []string{agentName, "mcp", verb}
	if agentName == "claude" {
		if scope == "" {
			scope = "user"
		}
		cmd = append(cmd, "--scope", scope)
	}
	cmd = append(cmd, "criteria")
	if verb == "add" {
		cmd = append(cmd, "--", exe, "mcp")
	}
	return cmd
}

// runAgentCLI runs the agent's CLI quietly (its output isn't ours to show).
func runAgentCLI(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.Stdout, cmd.Stderr = io.Discard, io.Discard
	cmd.Env = os.Environ()
	return cmd.Run()
}

func onPath(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}
