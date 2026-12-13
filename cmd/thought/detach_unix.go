//go:build !windows

package main

import (
	"os/exec"
	"syscall"
)

// detach puts the process in a session of its own, so it outlives the hook
// and the agent's signals don't reach it.
func detach(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
