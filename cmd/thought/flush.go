package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/Joaco-gavernet/thought/internal/config"
	"github.com/Joaco-gavernet/thought/internal/sender"
)

// startSending has the spool sent without making the hook wait: when a server
// is configured and no sender is running, it starts `thought flush` detached
// from the agent, and returns at once. Hooks must stay fast (Codex runs them
// synchronously), so no hook ever waits for the network.
func startSending(home string) {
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
	logError(home, spawnFlush())
}

// spawnFlush starts `thought flush --quiet` in the background. A variable so
// tests can see it called without starting processes.
var spawnFlush = func() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(exe, "flush", "--quiet")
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
	if err := fl.Parse(args); err != nil {
		return err
	}
	h, err := home()
	if err != nil {
		return err
	}
	cfg, err := config.Load(h)
	if err != nil {
		return err
	}
	s := sender.Sender{Home: h, Config: cfg, Version: version, Log: func(err error) { logError(h, err) }}
	res, err := s.Flush()
	if *quiet {
		if err != nil && !errors.Is(err, sender.ErrBusy) {
			logError(h, err)
		}
		return nil
	}
	if errors.Is(err, sender.ErrBusy) {
		fmt.Fprintln(out, "another thought flush is running; it sends these records too")
		return nil
	}
	fmt.Fprintf(out, "sent %d batches to %s: %d stored, %d already there, %d rejected, %d skipped\n",
		res.Batches, cfg.Server, res.Accepted, res.Duplicates, res.Rejected, res.Skipped)
	if res.Rejected > 0 || res.Skipped > 0 {
		fmt.Fprintf(out, "details in %s\n", filepath.Join(h, errorsLog))
	}
	if res.Pending {
		fmt.Fprintln(out, "more is waiting: run thought flush again")
	}
	return err
}
