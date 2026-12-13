// Command thought records what coding agents do. `thought install` adds hooks
// to the agent's settings; the agent then runs `thought hook <agent>` on every
// event, and thought stores the event and the new transcript lines.
package main

import (
	"bufio"
	"bytes"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/Joaco-gavernet/thought/internal/agent"
	"github.com/Joaco-gavernet/thought/internal/agent/claude"
	"github.com/Joaco-gavernet/thought/internal/agent/codex"
	"github.com/Joaco-gavernet/thought/internal/store"
)

// version is set at release time (-ldflags "-X main.version=...").
var version = "dev"

func init() {
	agent.Register(claude.Agent{})
	agent.Register(codex.Agent{})
}

const usage = `thought records what your coding agents do.

usage:
  thought install   [--agent auto|all|claude|codex] [--scope user|project] [--settings PATH] [--thinking-summaries]
  thought uninstall [--agent ...] [--scope user|project] [--settings PATH]
  thought status    [--agent ...] [--scope user|project] [--settings PATH]
  thought hook <agent>     (run by the agent on every event; reads its JSON on stdin)
  thought version

--agent auto (the default) installs for the agents found on this machine
(their config directory exists, or their command is on PATH); uninstall and
status look at every agent. Names can be combined: --agent claude,codex.

THOUGHT_HOME sets where thought keeps its data (default ~/.thought).
`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	cmd, args := os.Args[1], os.Args[2:]
	switch cmd {
	case "hook":
		// Never fails and never prints: see hook.go.
		os.Exit(runHook(args, os.Stdin))
	case "install", "uninstall", "status":
		if err := runSettings(cmd, args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "thought:", err)
			os.Exit(1)
		}
	case "version", "--version", "-v":
		fmt.Println("thought", version)
	case "help", "--help", "-h":
		fmt.Print(usage)
	default:
		fmt.Fprintf(os.Stderr, "thought: unknown command %q\n\n%s", cmd, usage)
		os.Exit(2)
	}
}

// home is thought's data directory: $THOUGHT_HOME or ~/.thought.
func home() (string, error) {
	if h := os.Getenv("THOUGHT_HOME"); h != "" {
		return filepath.Abs(h)
	}
	u, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(u, ".thought"), nil
}

func runSettings(cmd string, args []string, out io.Writer) error {
	fl := flag.NewFlagSet(cmd, flag.ContinueOnError)
	agentFlag := fl.String("agent", "auto", "auto, all, or agent names: "+strings.Join(agent.Names(), ","))
	scope := fl.String("scope", string(agent.ScopeUser), "user (every project) or project (this directory)")
	path := fl.String("settings", "", "hooks file to change (overrides --scope; needs one --agent)")
	thinking := fl.Bool("thinking-summaries", false, "also ask Claude Code to write reasoning summaries (install only)")
	if err := fl.Parse(args); err != nil {
		return err
	}
	agents, err := selectAgents(cmd, *agentFlag)
	if err != nil {
		return err
	}
	if *path != "" && len(agents) != 1 {
		return errors.New("--settings changes one file: name one agent with --agent")
	}
	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	var exe string
	if cmd == "install" {
		if exe, err = executable(); err != nil {
			return err
		}
	}
	for _, a := range agents {
		settingsPath := *path
		if settingsPath == "" {
			if settingsPath, err = a.SettingsPath(agent.Scope(*scope), cwd); err != nil {
				return err
			}
		}
		if settingsPath, err = filepath.Abs(settingsPath); err != nil {
			return err
		}
		switch cmd {
		case "install":
			if err := agent.Install(a, settingsPath, exe, agent.InstallOptions{ThinkingSummaries: *thinking}); err != nil {
				return fmt.Errorf("%s: %w", a.Name(), err)
			}
			events, err := agent.Installed(a, settingsPath)
			if err != nil {
				return err
			}
			fmt.Fprintf(out, "%s: installed %d hooks in %s\n", a.Name(), len(events), settingsPath)
			if note := a.InstallNote(); note != "" {
				fmt.Fprintf(out, "%s: %s\n", a.Name(), note)
			}
		case "uninstall":
			if err := agent.Uninstall(a, settingsPath); err != nil {
				return fmt.Errorf("%s: %w", a.Name(), err)
			}
			fmt.Fprintf(out, "%s: removed thought's hooks from %s (other hooks untouched)\n", a.Name(), settingsPath)
		case "status":
			if err := agentStatus(out, a, settingsPath); err != nil {
				return err
			}
		}
	}
	switch cmd {
	case "install":
		fmt.Fprintf(out, "hooks run: %s\n", agent.Command(exe, "<agent>"))
		fmt.Fprintln(out, "sessions started from now on are recorded; restart open sessions to include them.")
	case "status":
		return spoolStatus(out)
	}
	return nil
}

// selectAgents resolves --agent. "auto" means the agents found on this machine
// for install, and every agent for uninstall and status.
func selectAgents(cmd, flagValue string) ([]agent.Agent, error) {
	switch flagValue {
	case "all":
		return agent.All(), nil
	case "auto", "":
		if cmd != "install" {
			return agent.All(), nil
		}
		var found []agent.Agent
		for _, a := range agent.All() {
			if a.Detected() {
				found = append(found, a)
			}
		}
		if len(found) == 0 {
			return nil, fmt.Errorf("no supported agent found on this machine (%s); name one with --agent", strings.Join(agent.Names(), ", "))
		}
		return found, nil
	}
	var out []agent.Agent
	for _, n := range strings.Split(flagValue, ",") {
		a, err := agent.Get(strings.TrimSpace(n))
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, nil
}

// executable is the absolute path of this binary, refusing the temporary one
// `go run` builds: hooks pointing there would break once it's deleted.
func executable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if r, err := filepath.EvalSymlinks(exe); err == nil {
		exe = r
	}
	if strings.Contains(filepath.ToSlash(exe), "/go-build") {
		return "", errors.New("this is a temporary `go run` binary; build or install thought first (make build, or the install script)")
	}
	return filepath.Abs(exe)
}

func agentStatus(out io.Writer, a agent.Agent, settingsPath string) error {
	events, err := agent.Installed(a, settingsPath)
	if err != nil {
		return err
	}
	if len(events) == 0 {
		fmt.Fprintf(out, "%s: no thought hooks in %s\n", a.Name(), settingsPath)
	} else {
		fmt.Fprintf(out, "%s: %d hooks in %s\n  %s\n", a.Name(), len(events), settingsPath, strings.Join(events, ", "))
	}
	return nil
}

func spoolStatus(out io.Writer) error {
	h, err := home()
	if err != nil {
		return err
	}
	spool := filepath.Join(h, store.SpoolFile)
	n, err := countLines(spool)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		fmt.Fprintf(out, "spool: %s (empty: no events yet)\n", spool)
	case err != nil:
		return err
	default:
		fmt.Fprintf(out, "spool: %s (%d records)\n", spool, n)
	}
	if tail := lastLines(filepath.Join(h, errorsLog), 5); len(tail) > 0 {
		fmt.Fprintf(out, "last errors (%s):\n", filepath.Join(h, errorsLog))
		for _, l := range tail {
			fmt.Fprintln(out, "  "+l)
		}
	}
	return nil
}

func countLines(path string) (int, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	n := 0
	buf := make([]byte, 64*1024)
	for {
		c, err := f.Read(buf)
		n += bytes.Count(buf[:c], []byte{'\n'})
		if err == io.EOF {
			return n, nil
		}
		if err != nil {
			return n, err
		}
	}
}

func lastLines(path string, n int) []string {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	var lines []string
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		lines = append(lines, sc.Text())
		if len(lines) > n {
			lines = lines[1:]
		}
	}
	return lines
}
