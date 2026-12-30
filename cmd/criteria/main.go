// Command criteria records what coding agents do. `criteria install` adds hooks
// to the agent's settings; the agent then runs `criteria hook <agent>` on every
// event, and Criteria stores the event and the new transcript lines.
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

	"github.com/juanfraherrero/criteria/internal/agent"
	"github.com/juanfraherrero/criteria/internal/agent/claude"
	"github.com/juanfraherrero/criteria/internal/agent/codex"
	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/notes"
	"github.com/juanfraherrero/criteria/internal/store"
)

// version is set at release time (-ldflags "-X main.version=...").
var version = "dev"

func init() {
	agent.Register(claude.Agent{})
	agent.Register(codex.Agent{})
}

const usage = `Criteria records what your coding agents do.

usage:
  criteria up        [--port N] [--open] [--org NAME] [--owner LOGIN] [--no-install] [--source DIR]
                            run a Criteria server on this machine (Docker) and record this
                            machine's Claude Code and Codex sessions to it: the quickest start
  criteria down      [--purge]   stop it (--purge also deletes its data: can't be undone)
  criteria login     [--server URL] [--no-browser]
                            sign this machine in to a Criteria server: approve it in the
                            browser, and it gets its own token for your organization
  criteria logout           forget this machine's token
  criteria install   [--agent claude|codex] [--scope user|project] [--settings PATH] [--thinking-summaries] [--no-mcp]
                     [--server URL [--token TOKEN]]   (no token: signs in like criteria login)
  criteria uninstall [--agent claude|codex] [--scope user|project] [--settings PATH]
  criteria status    [--agent claude|codex] [--scope user|project] [--settings PATH]
  criteria flush            send the spool to the server now (hooks start it on their own)
  criteria eval --session ID [--runs 3] [--model claude-sonnet-5-5] [--check "make check"] [--repo-dir PATH]
                            replay a recorded session with and without advice (docs/eval.md)
  criteria analyze [--repo owner/name] [--min-split N] [--min-leaf N]
                            sync the repo's pull requests, analyze new attempts, rebuild its
                            groups and insights, and print where to see them
  criteria note write [--kind pitfall|fix|fact|warning] [--files a,b] [--scope swarm|repo] TEXT
  criteria note search TEXT | note vote ID confirm|refute | note list [--repo owner/name]
                            live notes: share discoveries with agents working in parallel
                            (docs/live-notes.md; agents get the same as MCP tools)
  criteria mcp              (run by the agent: the live-notes tools over MCP on stdio)
  criteria hook <agent>    (run by the agent on every event; reads its JSON on stdin)
  criteria version

CRITERIA_HOME sets where Criteria keeps its data (default ~/.criteria).
The server and token are saved in CRITERIA_HOME/config.json; CRITERIA_SERVER and
CRITERIA_TOKEN override them. Without a server, records stay in the spool.
`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	cmd, args := os.Args[1], os.Args[2:]
	switch cmd {
	case "hook":
		// Exit 0. Only context for the agent is printed (advice, live notes). See hook.go.
		os.Exit(runHook(args, os.Stdin))
	case "flush":
		if err := runFlush(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "eval":
		if err := runEval(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "analyze":
		if err := runAnalyze(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "mcp":
		if err := runMCP(args); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "note":
		if err := runNote(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "up":
		if err := runUp(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "down":
		if err := runDown(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "login":
		if err := runLogin(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "logout":
		if err := runLogout(args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "install", "uninstall", "status":
		if err := runSettings(cmd, args, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "criteria:", err)
			os.Exit(1)
		}
	case "version", "--version", "-v":
		fmt.Println("criteria", version)
	case "help", "--help", "-h":
		fmt.Print(usage)
	default:
		fmt.Fprintf(os.Stderr, "criteria: unknown command %q\n\n%s", cmd, usage)
		os.Exit(2)
	}
}

// home is Criteria's data directory: $CRITERIA_HOME or ~/.criteria.
func home() (string, error) {
	if h := os.Getenv("CRITERIA_HOME"); h != "" {
		return filepath.Abs(h)
	}
	u, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(u, ".criteria"), nil
}

func runSettings(cmd string, args []string, out io.Writer) error {
	// --server and --token only mean something to install.
	fl := flag.NewFlagSet(cmd, flag.ContinueOnError)
	agentName := fl.String("agent", claude.Name, "agent to set up: "+strings.Join(agent.Names(), ", "))
	scope := fl.String("scope", string(agent.ScopeUser), "user (every project) or project (this directory)")
	path := fl.String("settings", "", "settings file to change (overrides --scope)")
	thinking := fl.Bool("thinking-summaries", false, "also ask the agent to write reasoning summaries (install only)")
	server := fl.String("server", "", "the Criteria server to send records to, e.g. https://criteria.acme.dev (install only)")
	token := fl.String("token", "", "an API token (install only; or CRITERIA_TOKEN); without one, install signs in in the browser")
	noMCP := fl.Bool("no-mcp", false, "don't register the live-notes tools (MCP server) with the agent (install only)")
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
		if !*noMCP && notes.Enabled() && *path == "" {
			registerMCP(out, a.Name(), *scope, exe, runAgentCLI, onPath)
		}
		if a.Name() == "codex" {
			fmt.Fprintln(out, "Open /hooks in Codex and trust the Criteria hooks.")
		}
		fmt.Fprintln(out, "sessions started from now on are recorded; restart open sessions to include them.")
	case "uninstall":
		if err := a.Uninstall(settingsPath); err != nil {
			return err
		}
		if *path == "" {
			unregisterMCP(out, a.Name(), *scope, runAgentCLI, onPath)
		}
		fmt.Fprintf(out, "removed Criteria %s hooks from %s (other hooks untouched)\n", a.Name(), settingsPath)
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
		return "", errors.New("this is a temporary `go run` binary; build or install criteria first (make build, or the install script)")
	}
	return filepath.Abs(exe)
}

func status(out io.Writer, a agent.Agent, settingsPath string) error {
	events, err := a.Installed(settingsPath)
	if err != nil {
		return err
	}
	if len(events) == 0 {
		fmt.Fprintf(out, "%s: no Criteria hooks in %s\n", a.Name(), settingsPath)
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
		fmt.Fprintf(out, "server: %s (records are sent in the background; criteria flush sends now)\n", cfg.Server)
		switch {
		case cfg.Token == "":
			fmt.Fprintln(out, "account: signed out (criteria login)")
		case cfg.User != "":
			fmt.Fprintf(out, "account: %s in organization %s\n", cfg.User, cfg.Organization)
		case cfg.Organization != "":
			fmt.Fprintf(out, "account: organization %s\n", cfg.Organization)
		}
	} else {
		fmt.Fprintln(out, "server: none (records stay in the spool; criteria login --server URL)")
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
