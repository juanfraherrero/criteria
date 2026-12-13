package eval

import (
	"context"
	"encoding/json"
	"fmt"
	"runtime"
	"time"
)

// Job is one shadow: a side and a run number (1-based).
type Job struct {
	Side string // "with" | "without"
	Run  int
}

// Outcome is what one shadow produced.
type Outcome struct {
	Job
	AgentSession string // claude's own session id
	CostUSD      *float64
	Turns        *int
	DurationS    float64
	CheckPassed  bool
	PatchLines   int
	Evaluation   Evaluation
	Err          error // the shadow couldn't run at all; nothing else is meaningful
}

// Runner runs shadows from a Workspace.
type Runner struct {
	Ex            Executor
	Workspace     *Workspace
	Seed          Seed
	Model         string
	Check         string
	ClaudeTimeout time.Duration
	CheckTimeout  time.Duration
}

// claudeArgs is the headless run: acceptEdits and a fixed tool list, so
// nothing waits for a human.
func (r *Runner) claudeArgs() []string {
	return []string{"-p", "--model", r.Model, "--output-format", "json",
		"--permission-mode", "acceptEdits", "--allowedTools", "Bash,Read,Edit,Write,Glob,Grep",
		"--", r.Seed.Prompt}
}

// claudeEnv marks the shadow so it never feeds the analysis, and turns the
// advice off for the without side.
func (r *Runner) claudeEnv(side string) []string {
	env := []string{
		"CRITERIA_EVAL_OF=" + r.Seed.SessionID,
		"CRITERIA_EVAL_SIDE=" + side,
		"CRITERIA_ADVISE_MODE=assume",
		"CRITERIA_ADVISE=1",
	}
	if side == "without" {
		env[3] = "CRITERIA_ADVISE=0"
	}
	return env
}

// claudeResult is the part of `claude -p --output-format json` we keep.
type claudeResult struct {
	SessionID string   `json:"session_id"`
	Cost      *float64 `json:"total_cost_usd"`
	Turns     *int     `json:"num_turns"`
}

func parseClaude(out string) claudeResult {
	var c claudeResult
	_ = json.Unmarshal([]byte(out), &c) // a run that didn't print JSON has no cost
	return c
}

func shell(cmd string) (string, []string) {
	if runtime.GOOS == "windows" {
		return "cmd", []string{"/C", cmd}
	}
	return "sh", []string{"-c", cmd}
}

// check runs the repo's check command in dir and says whether it passed.
func (r *Runner) check(ctx context.Context, dir string) (bool, error) {
	name, args := shell(r.Check)
	res, err := r.Ex.Run(ctx, Cmd{Dir: dir, Name: name, Args: args, Timeout: r.CheckTimeout})
	if err != nil {
		return false, err
	}
	return res.ExitCode == 0, nil
}

// RunOne makes a worktree at the base commit, lets claude work in it, then
// measures the result. The worktree is removed by Workspace.Close.
func (r *Runner) RunOne(ctx context.Context, j Job) Outcome {
	o := Outcome{Job: j}
	dir, err := r.Workspace.Worktree(ctx, fmt.Sprintf("%s-%d", j.Side, j.Run))
	if err != nil {
		o.Err = err
		return o
	}
	start := time.Now()
	res, err := r.Ex.Run(ctx, Cmd{Dir: dir, Env: r.claudeEnv(j.Side), Name: "claude",
		Args: r.claudeArgs(), Timeout: r.ClaudeTimeout})
	o.DurationS = time.Since(start).Seconds()
	if err != nil {
		o.Err = fmt.Errorf("claude: %w", err)
		return o
	}
	c := parseClaude(res.Stdout)
	o.AgentSession, o.CostUSD, o.Turns = c.SessionID, c.Cost, c.Turns

	if o.CheckPassed, err = r.check(ctx, dir); err != nil {
		o.Err = fmt.Errorf("check: %w", err)
		return o
	}
	patch, changed, err := Patch(ctx, r.Ex, dir, r.Seed.BaseCommit)
	if err != nil {
		o.Err = err
		return o
	}
	o.PatchLines = CountPatchLines(patch)

	// Hidden tests go in after the patch is taken, so they never count as the
	// agent's work.
	var hidden *bool
	if f := r.Seed.Feature; f != nil && f.Merged && f.MergeCommit != "" && len(f.TestFiles) > 0 {
		if placed := CheckoutFiles(ctx, r.Ex, dir, f.MergeCommit, f.TestFiles); len(placed) > 0 {
			ok, err := r.check(ctx, dir)
			if err != nil {
				o.Err = fmt.Errorf("hidden tests: %w", err)
				return o
			}
			hidden = &ok
		}
	}
	o.Evaluation = Evaluate(changed, hidden)
	return o
}
