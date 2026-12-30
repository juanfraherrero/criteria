package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/juanfraherrero/criteria/internal/agent/codex"
	"github.com/juanfraherrero/criteria/internal/config"
	"github.com/juanfraherrero/criteria/internal/event"
	"github.com/juanfraherrero/criteria/internal/notes"
	"github.com/juanfraherrero/criteria/internal/sender"
	"github.com/juanfraherrero/criteria/internal/store"
)

// startSending leaves both cost collection and delivery to a detached process.
func startSending(home string, rec event.Record) {
	// A running sender cannot collect this thread's cost. Collect it even
	// when Criteria only records locally, before taking the sender lock.
	if rec.Agent == "codex" && rec.SessionID != "" && rec.AgentID == "" &&
		(rec.Event == "Stop" || rec.Event == "SessionEnd") && codex.HasAppServer() {
		logError(home, spawnFlush(rec.SessionID))
		return
	}
	cfg, err := config.Load(home)
	if err != nil {
		logError(home, err)
		return
	}
	if !cfg.Sends() {
		return
	}
	if info, err := os.Stat(filepath.Join(home, sender.LockName+".lock")); err == nil && time.Since(info.ModTime()) < time.Minute {
		return // a sender is running; it reads to the end of the spool
	}
	logError(home, spawnFlush(""))
}

// spawnFlush starts `criteria flush --quiet` in the background. A variable so
// tests can see it called without starting processes.
var spawnFlush = func(thread string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(exe, "flush", "--quiet")
	if thread != "" {
		cmd.Args = append(cmd.Args, "--codex-thread", thread)
	}
	detach(cmd)
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

// runFlush sends the spool now. Hooks start it with --quiet; people run it to
// send by hand and see what happened.
func runFlush(args []string, out io.Writer) error {
	fl := flag.NewFlagSet("flush", flag.ContinueOnError)
	quiet := fl.Bool("quiet", false, "print nothing; problems go to errors.log")
	thread := fl.String("codex-thread", "", "record the Codex thread's reported cost before sending")
	if err := fl.Parse(args); err != nil {
		return err
	}
	h, err := home()
	if err != nil {
		return err
	}
	if *thread != "" {
		if cost := codex.ThreadCost(*thread); cost != nil {
			logError(h, store.JSONL(h).Write(*cost))
		}
	}
	cfg, err := config.Load(h)
	if err != nil {
		if *quiet {
			logError(h, err)
			return nil
		}
		return err
	}
	if *thread != "" && !cfg.Sends() {
		return nil
	}
	s := sender.Sender{Home: h, Config: cfg, Version: version, Log: func(err error) { logError(h, err) }}
	res, err := s.Flush()
	if cfg.Sends() && !errors.Is(err, sender.ErrBusy) {
		// Live notes: send what this machine wrote, pull what others did.
		if inst, ierr := config.InstallationID(h); ierr == nil {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			logError(h, notes.Sync(ctx, nil, cfg, h, inst, time.Now(), !*quiet))
			cancel()
		}
	}
	if *quiet {
		if err != nil && !errors.Is(err, sender.ErrBusy) {
			logError(h, err)
		}
		return nil
	}
	if errors.Is(err, sender.ErrBusy) {
		fmt.Fprintln(out, "another criteria flush is running; it sends these records too")
		return nil
	}
	fmt.Fprintf(out, "sent %d batches to %s: %d stored, %d already there, %d rejected, %d skipped\n",
		res.Batches, cfg.Server, res.Accepted, res.Duplicates, res.Rejected, res.Skipped)
	if res.Rejected > 0 || res.Skipped > 0 {
		fmt.Fprintf(out, "details in %s\n", filepath.Join(h, errorsLog))
	}
	if res.Pending {
		fmt.Fprintln(out, "more is waiting: run criteria flush again")
	}
	return err
}
