package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/eval"
)

// runEval is `criteria eval`: flag wiring only; the work is in internal/eval.
func runEval(args []string, out io.Writer) error {
	fl := flag.NewFlagSet("eval", flag.ContinueOnError)
	session := fl.String("session", "", "the recorded session to replay (the agent's session id)")
	runs := fl.Int("runs", 3, "runs per side")
	model := fl.String("model", "claude-sonnet-5-5", "model the shadows use")
	check := fl.String("check", "make check", "command that checks the repo (also runs the PR's tests)")
	repoDir := fl.String("repo-dir", "", "a clone of the repo to add worktrees to (default: clone from GitHub)")
	if err := fl.Parse(args); err != nil {
		return err
	}
	if *session == "" {
		return fmt.Errorf("eval: --session is required")
	}
	h, err := home()
	if err != nil {
		return err
	}
	cfg, err := config.Load(h)
	if err != nil {
		return err
	}
	return eval.Run(context.Background(), eval.Deps{
		Client: &http.Client{Timeout: 30 * time.Second},
		Config: cfg,
		Exec:   eval.OSExecutor{},
		Out:    out,
	}, eval.Options{Session: *session, Runs: *runs, Model: *model, Check: *check, RepoDir: *repoDir})
}
