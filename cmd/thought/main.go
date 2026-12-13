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
	"github.com/Joaco-gavernet/thought/internal/config"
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
  thought install   [--agent claude|codex] [--scope user|project] [--settings PATH] [--thinking-summaries]
                    [--server URL --token TOKEN]
  thought uninstall [--agent claude|codex] [--scope user|project] [--settings PATH]
  thought status    [--agent claude|codex] [--scope user|project] [--settings PATH]
  thought flush            send the spool to the server now (hooks start it on their own)
  thought eval --session ID [--runs 3] [--model claude-sonnet-5-5] [--check "make check"] [--repo-dir PATH]
                           replay a recorded session with and without advice (docs/eval.md)
  thought hook <agent>    (run by the agent on every event; reads its JSON on stdin)
  thought version

THOUGHT_HOME sets where thought keeps its data (default ~/.thought).
--server and --token are saved in THOUGHT_HOME/config.json; THOUGHT_SERVER and
THOUGHT_TOKEN override them. Without a server, records stay in the spool.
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
	case "flush":
		if err := runFlush(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "thought:", err)
			os.Exit(1)
		}
	case "eval":
		if err := runEval(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "thought:", err)
			os.Exit(1)
		}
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
	// --server and --token only mean something to install.
	fl := flag.NewFlagSet(cmd, flag.ContinueOnError)
	agentName := fl.String("agent", claude.Name, "agent to set up: "+strings.Join(agent.Names(), ", "))
	scope := fl.String("scope", string(agent.ScopeUser), "user (every project) or project (this directory)")
	path := fl.String("settings", "", "settings file to change (overrides --scope)")
	thinking := fl.Bool("thinking-summaries", false, "also ask the agent to write reasoning summaries (install only)")
	server := fl.String("server", "", "the ingest API to send records to, e.g. http://host:3000 (install only)")
	token := fl.String("token", "", "the ingest API's token (install only; or THOUGHT_TOKEN)")
	if err := fl.Parse(args); err != nil {
		return err
	}
	a, err := agent.Get(*agentName)
	if err != nil {
		return err
	}
	settingsPath := *path
	if settingsPath == "" {
		cwd, err := os.Getwd()
		if err != nil {
			return err
		}
		if settingsPath, err = a.SettingsPath(agent.Scope(*scope), cwd); err != nil {
			return err
		}
	}
	if settingsPath, err = filepath.Abs(settingsPath); err != nil {
		return err
	}

	switch cmd {
	case "install":
		if *server != "" {
			if err := saveServer(out, *server, *token); err != nil {
				return err
			}
		}
		exe, err := executable()
		if err != nil {
			return err
		}
		if err := a.Install(settingsPath, exe, agent.InstallOptions{ThinkingSummaries: *thinking}); err != nil {
			return err
		}
		events, err := a.Installed(settingsPath)
		if err != nil {
			return err
		}
		fmt.Fprintf(out, "installed %d %s hooks in %s\nthey run: %s\n", len(events), a.Name(), settingsPath, fmt.Sprintf(`"%s" hook %s`, filepath.ToSlash(exe), a.Name()))
		if a.Name() == "codex" {
			fmt.Fprintln(out, "Open /hooks in Codex and trust the Thought hooks.")
		}
		fmt.Fprintln(out, "sessions started from now on are recorded; restart open sessions to include them.")
	case "uninstall":
		if err := a.Uninstall(settingsPath); err != nil {
			return err
		}
		fmt.Fprintf(out, "removed thought's %s hooks from %s (other hooks untouched)\n", a.Name(), settingsPath)
	case "status":
		return status(out, a, settingsPath)
	}
	return nil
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

func status(out io.Writer, a agent.Agent, settingsPath string) error {
	events, err := a.Installed(settingsPath)
	if err != nil {
		return err
	}
	if len(events) == 0 {
		fmt.Fprintf(out, "%s: no thought hooks in %s\n", a.Name(), settingsPath)
	} else {
		fmt.Fprintf(out, "%s: %d hooks in %s\n  %s\n", a.Name(), len(events), settingsPath, strings.Join(events, ", "))
	}
	h, err := home()
	if err != nil {
		return err
	}
	if cfg, err := config.Load(h); err != nil {
		fmt.Fprintf(out, "server: %v\n", err)
	} else if cfg.Sends() {
		fmt.Fprintf(out, "server: %s (records are sent in the background; thought flush sends now)\n", cfg.Server)
	} else {
		fmt.Fprintln(out, "server: none (records stay in the spool; thought install --server URL --token TOKEN)")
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
