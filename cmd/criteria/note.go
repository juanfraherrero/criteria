package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/notes"
)

// `criteria note write|search|vote|list`: the live-notes tools in the shell,
// for harnesses without MCP (docs/live-notes.md).
func runNote(args []string, out io.Writer) error {
	if len(args) == 0 {
		return errors.New("usage: criteria note write|search|vote|list (see criteria help)")
	}
	h, err := home()
	if err != nil {
		return err
	}
	cwd, _ := os.Getwd()
	now := time.Now()
	sub, rest := args[0], args[1:]
	if sub == "list" {
		repo := ""
		if s, ok := notes.FindSession(h, cwd, now); ok {
			repo = s.Repo
		}
		fl := flag.NewFlagSet("note list", flag.ContinueOnError)
		fl.StringVar(&repo, "repo", repo, "owner/name (default: the current session's)")
		if err := fl.Parse(rest); err != nil {
			return err
		}
		if repo == "" {
			return errors.New("no repository: pass --repo owner/name")
		}
		ns, err := notes.Open(h).Notes(repo)
		if err != nil {
			return err
		}
		if len(ns) == 0 {
			fmt.Fprintf(out, "no notes for %s on this machine\n", repo)
		}
		for _, n := range ns {
			fmt.Fprintln(out, notes.Line(n, now))
		}
		return nil
	}
	s, ok := notes.FindSession(h, cwd, now)
	if !ok {
		return fmt.Errorf("no active session in %s: run this from an agent's session, or set CRITERIA_SESSION_ID", cwd)
	}
	switch sub {
	case "write":
		fl := flag.NewFlagSet("note write", flag.ContinueOnError)
		kind := fl.String("kind", "pitfall", strings.Join(notes.Kinds, ", "))
		files := fl.String("files", "", "comma-separated repository paths it is about")
		scope := fl.String("scope", "swarm", "swarm or repo")
		if err := fl.Parse(rest); err != nil {
			return err
		}
		var fs []string
		if *files != "" {
			fs = strings.Split(*files, ",")
		}
		n, merged, err := notes.Write(h, s, notes.WriteInput{Text: strings.Join(fl.Args(), " "), Kind: *kind, Files: fs, Scope: *scope}, now)
		if err != nil {
			return err
		}
		syncSoon(h)
		if merged {
			fmt.Fprintf(out, "already known: counted as a confirmation of %s\n", n.ClientID)
		} else {
			fmt.Fprintf(out, "saved %s\n", n.ClientID)
		}
	case "search":
		text, err := callNoteTool("criteria_note_search", mustJSON(map[string]any{"query": strings.Join(rest, " ")}), h, cwd)
		if err != nil {
			return err
		}
		fmt.Fprintln(out, text)
	case "vote":
		if len(rest) < 2 {
			return errors.New("usage: criteria note vote <id> confirm|refute [reason]")
		}
		n, err := notes.VoteLocal(h, rest[0], rest[1], strings.Join(rest[2:], " "), s, now)
		if err != nil {
			return err
		}
		syncSoon(h)
		fmt.Fprintf(out, "%s recorded (+%d/-%d, %s)\n", rest[1], n.Confirmations, n.Refutations, n.Status)
	default:
		return fmt.Errorf("unknown note command %q: write, search, vote or list", sub)
	}
	return nil
}

func mustJSON(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}
