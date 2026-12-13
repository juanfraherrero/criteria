package eval

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// A temp HOME keeps git (and anything else) away from the real one.
func isolate(t *testing.T) {
	t.Helper()
	home := t.TempDir()
	for _, k := range []string{"HOME", "USERPROFILE", "CRITERIA_HOME"} {
		t.Setenv(k, home)
	}
	t.Setenv("CLAUDE_CONFIG_DIR", "")
	t.Setenv("CODEX_HOME", "")
	t.Setenv("GIT_CONFIG_GLOBAL", filepath.Join(home, "gitconfig"))
	t.Setenv("GIT_AUTHOR_NAME", "t")
	t.Setenv("GIT_AUTHOR_EMAIL", "t@example.com")
	t.Setenv("GIT_COMMITTER_NAME", "t")
	t.Setenv("GIT_COMMITTER_EMAIL", "t@example.com")
}

func run(t *testing.T, dir string, name string, args ...string) string {
	t.Helper()
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%s %v: %v\n%s", name, args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func write(t *testing.T, dir, rel, content string) {
	t.Helper()
	p := filepath.Join(dir, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// repoWithPR builds a repo with a base commit and a "merge" commit that adds
// the PR's code and its test.
func repoWithPR(t *testing.T) (dir, base, merge string) {
	t.Helper()
	dir = t.TempDir()
	if r, err := filepath.EvalSymlinks(dir); err == nil {
		dir = r
	}
	run(t, dir, "git", "init", "-q")
	write(t, dir, "README.md", "base\n")
	run(t, dir, "git", "add", "-A")
	run(t, dir, "git", "commit", "-qm", "base")
	base = run(t, dir, "git", "rev-parse", "HEAD")
	write(t, dir, "feature.txt", "feature\n")
	write(t, dir, "pkg/x_test.go", "package pkg\n")
	run(t, dir, "git", "add", "-A")
	run(t, dir, "git", "commit", "-qm", "merge")
	merge = run(t, dir, "git", "rev-parse", "HEAD")
	run(t, dir, "git", "checkout", "-q", base) // the clone is at the base, as a developer's would be
	return
}

func worktrees(t *testing.T, repo string) int {
	t.Helper()
	return strings.Count(run(t, repo, "git", "worktree", "list", "--porcelain"), "worktree ")
}

func seedFor(base, merge string) Seed {
	return Seed{SessionID: "abcdef123456", Repo: "acme/shop", BaseCommit: base, Prompt: "add an export button",
		Feature: &Feature{PRNumber: 12, Merged: true, MergeCommit: merge, TestFiles: []string{"pkg/x_test.go", "gone_test.go"}}}
}

func TestIsTestPathMirrorsTheServerRule(t *testing.T) {
	for p, want := range map[string]bool{
		"src/a.spec.ts": true, "src/a.TEST.js": true, "internal/x/x_test.go": true, "tests/a.txt": true,
		"pkg/__tests__/a.js": true, "test_foo.py": true, "pkg/test_foo.py": true,
		"src/a.ts": false, "README.md": false, "latest/a.txt": false, "src/contest.go": false,
	} {
		if got := IsTestPath(p); got != want {
			t.Errorf("IsTestPath(%q) = %v, want %v", p, got, want)
		}
	}
}

func TestEvaluate(t *testing.T) {
	yes, no := true, false
	e := Evaluate([]string{"src/a.go", "src/a_test.go"}, &yes)
	if !e.TestsRun || *e.HiddenPassed != 1 || *e.HiddenTotal != 1 || len(e.Files) != 2 {
		t.Errorf("passing hidden tests: %+v", e)
	}
	e = Evaluate([]string{"src/a.go"}, &no)
	if e.TestsRun || *e.HiddenPassed != 0 || *e.HiddenTotal != 1 {
		t.Errorf("failing hidden tests: %+v", e)
	}
	e = Evaluate([]string{strings.Repeat("a", 301)}, nil)
	if e.HiddenTotal != nil || e.HiddenPassed != nil || len(e.Files) != 0 {
		t.Errorf("no hidden tests, file name too long for the server: %+v", e)
	}
}

func TestCountPatchLines(t *testing.T) {
	patch := "diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1 +1,2 @@\n-old\n+new\n+more\n context\n"
	if n := CountPatchLines(patch); n != 3 {
		t.Errorf("got %d, want 3", n)
	}
}

func seedServer(t *testing.T, status int, body any) (config.Config, *int) {
	t.Helper()
	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if r.Header.Get("Authorization") != "Bearer tok" || r.URL.Path != "/v1/eval/seed/sess-1" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(body)
	}))
	t.Cleanup(srv.Close)
	return config.Config{Server: srv.URL, Token: "tok"}, &hits
}

func TestFetchSeed(t *testing.T) {
	cfg, _ := seedServer(t, 200, map[string]any{
		"sessionId": "sess-1", "repo": "a/b", "baseCommit": "abc", "prompt": "do it", "adviceBlock": nil,
		"feature": map[string]any{"prNumber": 4, "merged": true, "mergeCommit": "def", "testFiles": []string{"a_test.go"}},
	})
	s, err := FetchSeed(context.Background(), http.DefaultClient, cfg, "sess-1")
	if err != nil {
		t.Fatal(err)
	}
	if s.Repo != "a/b" || s.BaseCommit != "abc" || s.Feature == nil || s.Feature.PRNumber != 4 || s.Feature.TestFiles[0] != "a_test.go" {
		t.Errorf("seed: %+v", s)
	}
}

func TestFetchSeedFailures(t *testing.T) {
	cfg, _ := seedServer(t, 404, map[string]string{})
	if _, err := FetchSeed(context.Background(), http.DefaultClient, cfg, "sess-1"); err == nil || !strings.Contains(err.Error(), "doesn't know") {
		t.Errorf("404: %v", err)
	}
	cfg, _ = seedServer(t, 200, map[string]any{"repo": "a/b", "baseCommit": "", "prompt": "x"})
	if _, err := FetchSeed(context.Background(), http.DefaultClient, cfg, "sess-1"); err == nil || !strings.Contains(err.Error(), "base commit") {
		t.Errorf("no base commit: %v", err)
	}
	if _, err := FetchSeed(context.Background(), http.DefaultClient, config.Config{}, "sess-1"); err == nil {
		t.Error("no server configured should fail")
	}
}

func TestWorktreeAtBaseInsideDevelopersClone(t *testing.T) {
	isolate(t)
	repo, base, merge := repoWithPR(t)
	w, err := Prepare(context.Background(), OSExecutor{}, seedFor(base, merge), WorkspaceOptions{RepoDir: repo})
	if err != nil {
		t.Fatal(err)
	}
	dir, err := w.Worktree(context.Background(), "with-1")
	if err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "git", "rev-parse", "HEAD"); got != base {
		t.Errorf("worktree at %s, want %s", got, base)
	}
	if _, err := os.Stat(filepath.Join(dir, "feature.txt")); err == nil {
		t.Error("the worktree has the PR's code; it must be at the base")
	}
	if run(t, dir, "git", "branch", "--show-current") != "" {
		t.Error("worktree is not detached")
	}
	if worktrees(t, repo) != 2 {
		t.Errorf("want main + 1 worktree")
	}
	w.Close()
	if worktrees(t, repo) != 1 {
		t.Error("Close left a worktree in the developer's clone")
	}
	if _, err := os.Stat(dir); err == nil {
		t.Error("Close left the worktree directory")
	}
	if got := run(t, repo, "git", "rev-parse", "HEAD"); got != base {
		t.Error("the developer's clone moved")
	}
}

func TestPrepareClonesIntoATempDirAndCloseRemovesIt(t *testing.T) {
	isolate(t)
	src, base, merge := repoWithPR(t)
	w, err := Prepare(context.Background(), OSExecutor{}, seedFor(base, merge), WorkspaceOptions{CloneURL: src, Repo: "acme/shop"})
	if err != nil {
		t.Fatal(err)
	}
	tmp := w.tmp
	dir, err := w.Worktree(context.Background(), "without-1")
	if err != nil {
		t.Fatal(err)
	}
	if got := run(t, dir, "git", "rev-parse", "HEAD"); got != base {
		t.Errorf("worktree at %s, want %s", got, base)
	}
	if !strings.HasPrefix(dir, tmp) {
		t.Errorf("worktree %s is not under the temp clone %s", dir, tmp)
	}
	w.Close()
	if _, err := os.Stat(tmp); err == nil {
		t.Error("Close left the temp clone")
	}
}

func TestPrepareFailureStillCleansUp(t *testing.T) {
	isolate(t)
	w, err := Prepare(context.Background(), OSExecutor{}, seedFor("abc", ""), WorkspaceOptions{CloneURL: filepath.Join(t.TempDir(), "nope"), Repo: "a/b"})
	if err == nil {
		t.Fatal("cloning a missing repo should fail")
	}
	tmp := w.tmp
	w.Close()
	if _, err := os.Stat(tmp); err == nil {
		t.Error("temp dir left behind after a failed clone")
	}
}

func TestPrepareUnknownBaseCommit(t *testing.T) {
	isolate(t)
	repo, _, _ := repoWithPR(t)
	w, err := Prepare(context.Background(), OSExecutor{}, seedFor(strings.Repeat("0", 40), ""), WorkspaceOptions{RepoDir: repo})
	defer w.Close()
	if err == nil || !strings.Contains(err.Error(), "base commit") {
		t.Errorf("err = %v", err)
	}
}

func TestHiddenTestsComeFromTheMergeCommitAndStayOutOfThePatch(t *testing.T) {
	isolate(t)
	repo, base, merge := repoWithPR(t)
	ctx := context.Background()
	w, err := Prepare(ctx, OSExecutor{}, seedFor(base, merge), WorkspaceOptions{RepoDir: repo})
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	dir, _ := w.Worktree(ctx, "with-1")
	write(t, dir, "mine.txt", "agent work\n")

	patch, files, err := Patch(ctx, OSExecutor{}, dir, base)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 || files[0] != "mine.txt" || CountPatchLines(patch) != 1 {
		t.Errorf("patch files %v, lines %d", files, CountPatchLines(patch))
	}
	placed := CheckoutFiles(ctx, OSExecutor{}, dir, merge, []string{"pkg/x_test.go", "gone_test.go"})
	if len(placed) != 1 || placed[0] != "pkg/x_test.go" {
		t.Errorf("placed %v (a file the commit lacks is skipped)", placed)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "pkg/x_test.go")); err != nil || strings.ReplaceAll(string(b), "\r\n", "\n") != "package pkg\n" {
		t.Errorf("hidden test content: %q %v", b, err)
	}
}

// fakeExec runs git for real, and fakes claude and the check command.
type fakeExec struct {
	mu        sync.Mutex
	claude    []Cmd
	failClaud bool
}

func (f *fakeExec) Run(ctx context.Context, c Cmd) (Result, error) {
	switch c.Name {
	case "claude":
		f.mu.Lock()
		f.claude = append(f.claude, c)
		f.mu.Unlock()
		if f.failClaud {
			return Result{}, errors.New("claude: not installed")
		}
		// Only the "with" side fixes the problem.
		if envOf(c, "CRITERIA_EVAL_SIDE") == "with" {
			_ = os.WriteFile(filepath.Join(c.Dir, "ok.txt"), []byte("ok\n"), 0o644)
		}
		return Result{Stdout: `{"type":"result","session_id":"agent-` + envOf(c, "CRITERIA_EVAL_SIDE") + `","total_cost_usd":0.09,"num_turns":7}`}, nil
	case "sh", "cmd":
		// The check passes when the agent's fix is there.
		if _, err := os.Stat(filepath.Join(c.Dir, "ok.txt")); err != nil {
			return Result{ExitCode: 1}, nil
		}
		return Result{}, nil
	}
	return OSExecutor{}.Run(ctx, c)
}

func envOf(c Cmd, key string) string {
	v := ""
	for _, e := range c.Env {
		if k, val, ok := strings.Cut(e, "="); ok && k == key {
			v = val
		}
	}
	return v
}

type uploaded struct {
	mu   sync.Mutex
	body map[string]any
	auth string
}

func fullServer(t *testing.T, seed Seed) (config.Config, *uploaded) {
	t.Helper()
	up := &uploaded{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/eval/seed/"+seed.SessionID:
			_ = json.NewEncoder(w).Encode(seed)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/analysis/replays":
			up.mu.Lock()
			defer up.mu.Unlock()
			up.auth = r.Header.Get("Authorization")
			_ = json.NewDecoder(r.Body).Decode(&up.body)
			_, _ = w.Write([]byte(`{"saved":6}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return config.Config{Server: srv.URL, Token: "tok"}, up
}

func TestRunReplaysBothSidesAndUploads(t *testing.T) {
	isolate(t)
	repo, base, merge := repoWithPR(t)
	seed := seedFor(base, merge)
	cfg, up := fullServer(t, seed)
	ex := &fakeExec{}
	var out bytes.Buffer
	err := Run(context.Background(), Deps{Client: http.DefaultClient, Config: cfg, Exec: ex, Out: &out}, Options{
		Session: seed.SessionID, Runs: 3, Model: "claude-sonnet-5-5", Check: "make check", RepoDir: repo,
		Parallel: 4, Now: func() time.Time { return time.Date(2026, 12, 13, 0, 0, 0, 0, time.UTC) },
	})
	if err != nil {
		t.Fatal(err)
	}

	// claude: the documented command and environment, per side.
	if len(ex.claude) != 6 {
		t.Fatalf("claude ran %d times, want 6", len(ex.claude))
	}
	for _, c := range ex.claude {
		want := []string{"-p", "--model", "claude-sonnet-5-5", "--output-format", "json", "--permission-mode", "acceptEdits",
			"--allowedTools", "Bash,Read,Edit,Write,Glob,Grep", "--", "add an export button"}
		if strings.Join(c.Args, "|") != strings.Join(want, "|") {
			t.Errorf("args: %v", c.Args)
		}
		side := envOf(c, "CRITERIA_EVAL_SIDE")
		if envOf(c, "CRITERIA_EVAL_OF") != seed.SessionID || envOf(c, "CRITERIA_ADVISE_MODE") != "assume" {
			t.Errorf("env of %s: %v", side, c.Env)
		}
		if (side == "without") != (envOf(c, "CRITERIA_ADVISE") == "0") {
			t.Errorf("CRITERIA_ADVISE=0 must be set for without only: side %s, env %v", side, c.Env)
		}
		if c.Timeout == 0 {
			t.Error("claude has no timeout")
		}
	}

	// the upload
	if up.auth != "Bearer tok" {
		t.Errorf("auth %q", up.auth)
	}
	if up.body["experiment"] != "eval-abcdef12-2026-12-13" || up.body["repo"] != "acme/shop" || up.body["model"] != "claude-sonnet-5-5" {
		t.Errorf("upload header: %v", up.body)
	}
	runs := up.body["runs"].([]any)
	if len(runs) != 6 {
		t.Fatalf("%d runs uploaded", len(runs))
	}
	seen := map[string]int{}
	for _, r := range runs {
		m := r.(map[string]any)
		side := m["side"].(string)
		seen[side]++
		ev := m["evaluation"].(map[string]any)
		with := side == "with"
		if m["task"] != "12" || m["costUsd"] != 0.09 || m["turns"] != float64(7) || m["checkPassed"] != with {
			t.Errorf("%s run: %v", side, m)
		}
		if ev["hiddenTotal"] != float64(1) || (ev["hiddenPassed"] == float64(1)) != with {
			t.Errorf("%s hidden tests: %v", side, ev)
		}
		if with && m["patchLines"] != float64(1) {
			t.Errorf("patch lines %v: hidden tests leaked into the patch?", m["patchLines"])
		}
		if m["sessionId"] != "agent-"+side {
			t.Errorf("session id %v", m["sessionId"])
		}
	}
	if seen["with"] != 3 || seen["without"] != 3 {
		t.Errorf("sides: %v", seen)
	}
	if !strings.Contains(out.String(), "without") || !strings.Contains(out.String(), "$0.090") {
		t.Errorf("summary:\n%s", out.String())
	}
	if worktrees(t, repo) != 1 {
		t.Error("worktrees left in the developer's clone")
	}
}

func TestRunWithoutAMergedFeatureUsesTheSessionAsTask(t *testing.T) {
	isolate(t)
	repo, base, _ := repoWithPR(t)
	seed := seedFor(base, "")
	seed.Feature = nil
	cfg, up := fullServer(t, seed)
	err := Run(context.Background(), Deps{Client: http.DefaultClient, Config: cfg, Exec: &fakeExec{}, Out: &bytes.Buffer{}},
		Options{Session: seed.SessionID, Runs: 1, Model: "m", Check: "true", RepoDir: repo})
	if err != nil {
		t.Fatal(err)
	}
	r := up.body["runs"].([]any)[0].(map[string]any)
	ev := r["evaluation"].(map[string]any)
	if r["task"] != "abcdef12" {
		t.Errorf("task %v", r["task"])
	}
	if _, ok := ev["hiddenTotal"]; ok {
		t.Errorf("no PR, so no hidden tests: %v", ev)
	}
}

func TestRunCleansUpWhenEveryShadowFails(t *testing.T) {
	isolate(t)
	repo, base, merge := repoWithPR(t)
	seed := seedFor(base, merge)
	cfg, up := fullServer(t, seed)
	var out bytes.Buffer
	err := Run(context.Background(), Deps{Client: http.DefaultClient, Config: cfg, Exec: &fakeExec{failClaud: true}, Out: &out},
		Options{Session: seed.SessionID, Runs: 1, Model: "m", Check: "true", RepoDir: repo})
	if err == nil || !strings.Contains(err.Error(), "nothing to upload") {
		t.Errorf("err = %v", err)
	}
	if up.body != nil {
		t.Error("uploaded runs that never ran")
	}
	if !strings.Contains(out.String(), "error") {
		t.Errorf("the summary should show the failures:\n%s", out.String())
	}
	if worktrees(t, repo) != 1 {
		t.Error("worktrees left behind after failures")
	}
}

func TestRunUnknownSession(t *testing.T) {
	cfg, _ := seedServer(t, 404, map[string]string{})
	err := Run(context.Background(), Deps{Client: http.DefaultClient, Config: cfg, Exec: &fakeExec{}, Out: &bytes.Buffer{}},
		Options{Session: "sess-1", Model: "m", Check: "true"})
	if err == nil {
		t.Error("an unknown session should fail before touching git")
	}
}

func TestOSExecutorReportsExitCodesAndTimeouts(t *testing.T) {
	r, err := OSExecutor{}.Run(context.Background(), Cmd{Name: "git", Args: []string{"--no-such-flag"}})
	if err != nil || r.ExitCode == 0 {
		t.Errorf("non-zero exit: %+v %v", r, err)
	}
	if _, err := (OSExecutor{}).Run(context.Background(), Cmd{Name: "definitely-not-a-command-xyz"}); err == nil {
		t.Error("a command that can't start is an error")
	}
	if exe, err := exec.LookPath("sleep"); err == nil {
		r, err := OSExecutor{}.Run(context.Background(), Cmd{Name: exe, Args: []string{"5"}, Timeout: 100 * time.Millisecond})
		if err != nil || !r.TimedOut {
			t.Errorf("timeout: %+v %v", r, err)
		}
	}
}
