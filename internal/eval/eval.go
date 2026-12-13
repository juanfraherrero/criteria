package eval

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"
	"text/tabwriter"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// Options is `criteria eval`'s flags.
type Options struct {
	Session       string
	Runs          int
	Model         string
	Check         string
	RepoDir       string
	CloneURL      string // overrides the GitHub URL (tests)
	Parallel      int    // shadows at once (default 4)
	ClaudeTimeout time.Duration
	CheckTimeout  time.Duration
	Now           func() time.Time
}

// Deps are what Run talks to.
type Deps struct {
	Client *http.Client
	Config config.Config
	Exec   Executor
	Out    io.Writer
}

func (o *Options) defaults() {
	if o.Runs <= 0 {
		o.Runs = 3
	}
	if o.Parallel <= 0 {
		o.Parallel = 4
	}
	if o.ClaudeTimeout == 0 {
		o.ClaudeTimeout = 20 * time.Minute
	}
	if o.CheckTimeout == 0 {
		o.CheckTimeout = 10 * time.Minute
	}
	if o.Now == nil {
		o.Now = time.Now
	}
}

// ShortID is the first 8 characters of a session id.
func ShortID(s string) string {
	if len(s) > 8 {
		return s[:8]
	}
	return s
}

// Run replays a session: fetch its seed, run every side and run in its own
// worktree, upload the results and print a summary. Every worktree and temp
// clone is removed on the way out, failures included.
func Run(ctx context.Context, d Deps, o Options) error {
	o.defaults()
	seed, err := FetchSeed(ctx, d.Client, d.Config, o.Session)
	if err != nil {
		return err
	}
	seed.SessionID = o.Session
	ws, err := Prepare(ctx, d.Exec, seed, WorkspaceOptions{RepoDir: o.RepoDir, CloneURL: o.CloneURL, Repo: seed.Repo})
	if ws != nil {
		defer ws.Close()
	}
	if err != nil {
		return err
	}
	r := &Runner{Ex: d.Exec, Workspace: ws, Seed: seed, Model: o.Model, Check: o.Check,
		ClaudeTimeout: o.ClaudeTimeout, CheckTimeout: o.CheckTimeout}

	var jobs []Job
	for run := 1; run <= o.Runs; run++ {
		jobs = append(jobs, Job{"without", run}, Job{"with", run})
	}
	outcomes := make([]Outcome, len(jobs))
	sem := make(chan struct{}, o.Parallel)
	var wg sync.WaitGroup
	for i, j := range jobs {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			outcomes[i] = r.RunOne(ctx, j)
		}()
	}
	wg.Wait()

	printSummary(d.Out, outcomes)

	task := ShortID(seed.SessionID)
	if seed.Feature != nil {
		task = strconv.Itoa(seed.Feature.PRNumber)
	}
	experiment := fmt.Sprintf("eval-%s-%s", ShortID(seed.SessionID), o.Now().Format("2006-01-02"))
	u, ok := BuildUpload(seed, experiment, task, o.Model, outcomes)
	if !ok {
		return fmt.Errorf("no shadow ran to the end; nothing to upload")
	}
	if err := Upload(ctx, d.Client, d.Config, u); err != nil {
		return err
	}
	fmt.Fprintf(d.Out, "uploaded %d runs as %s (task %s)\n", len(u.Runs), experiment, task)
	return nil
}

func printSummary(out io.Writer, outcomes []Outcome) {
	tw := tabwriter.NewWriter(out, 0, 4, 2, ' ', 0)
	fmt.Fprintln(tw, "side\trun\tcheck\thidden\ttests\tpatch\tcost\tturns\tsecs")
	for _, o := range outcomes {
		if o.Err != nil {
			fmt.Fprintf(tw, "%s\t%d\terror: %v\n", o.Side, o.Run, o.Err)
			continue
		}
		hidden := "-"
		if o.Evaluation.HiddenPassed != nil {
			hidden = fmt.Sprintf("%d/%d", *o.Evaluation.HiddenPassed, *o.Evaluation.HiddenTotal)
		}
		cost, turns := "-", "-"
		if o.CostUSD != nil {
			cost = fmt.Sprintf("$%.3f", *o.CostUSD)
		}
		if o.Turns != nil {
			turns = strconv.Itoa(*o.Turns)
		}
		fmt.Fprintf(tw, "%s\t%d\t%s\t%s\t%v\t%d\t%s\t%s\t%.0f\n", o.Side, o.Run, passFail(o.CheckPassed),
			hidden, o.Evaluation.TestsRun, o.PatchLines, cost, turns, o.DurationS)
	}
	tw.Flush()
}

func passFail(b bool) string {
	if b {
		return "pass"
	}
	return "fail"
}
