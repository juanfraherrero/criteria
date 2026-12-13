// Package eval runs shadow replays of a recorded session (stage E of the
// insight pipeline, docs/insight-pipeline.md): the same prompt, from the same
// base commit, with and without Criteria's advice, judged by the merged pull
// request's own tests. See docs/eval.md.
package eval

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"time"
)

// Cmd is one process to run. Env entries (KEY=value) are added to the
// parent's environment; a later duplicate wins.
type Cmd struct {
	Dir     string
	Env     []string
	Name    string
	Args    []string
	Timeout time.Duration // 0 = none
}

// Result is how a process ended. A non-zero ExitCode is not an error: only a
// process that could not be started is.
type Result struct {
	Stdout, Stderr string
	ExitCode       int
	TimedOut       bool
}

// Executor runs commands. Tests inject a fake, so they never run claude.
type Executor interface {
	Run(ctx context.Context, c Cmd) (Result, error)
}

// OSExecutor runs real processes.
type OSExecutor struct{}

func (OSExecutor) Run(ctx context.Context, c Cmd) (Result, error) {
	if c.Timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, c.Timeout)
		defer cancel()
	}
	cmd := exec.CommandContext(ctx, c.Name, c.Args...)
	cmd.Dir = c.Dir
	cmd.Env = append(os.Environ(), c.Env...)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	err := cmd.Run()
	res := Result{Stdout: out.String(), Stderr: errb.String()}
	if err == nil {
		return res, nil
	}
	if ctx.Err() != nil {
		res.TimedOut = errors.Is(ctx.Err(), context.DeadlineExceeded)
		res.ExitCode = -1
		return res, nil
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		res.ExitCode = ee.ExitCode()
		return res, nil
	}
	return res, err
}
