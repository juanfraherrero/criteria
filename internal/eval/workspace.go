package eval

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const gitTimeout = 5 * time.Minute

// Workspace is a repository to cut shadow worktrees from, outside the
// developer's working copy.
type Workspace struct {
	ex      Executor
	repoDir string // the clone, or the developer's clone given with --repo-dir
	tmp     string // temp dir holding the clone (if any) and every worktree
	base    string
	mu      sync.Mutex // git worktree add/remove don't like running concurrently
	trees   []string
}

// WorkspaceOptions says where the repository comes from.
type WorkspaceOptions struct {
	RepoDir  string // an existing clone: worktrees are added to it
	CloneURL string // what to clone otherwise (default https://github.com/<repo>.git)
	Repo     string // owner/name
}

// Prepare makes sure the base commit (and the merge commit, if any) can be
// checked out, cloning the repo into a temp dir unless RepoDir is set. Close
// it even when Prepare fails.
func Prepare(ctx context.Context, ex Executor, seed Seed, o WorkspaceOptions) (*Workspace, error) {
	tmp, err := os.MkdirTemp("", "criteria-eval-")
	if err != nil {
		return nil, err
	}
	if resolved, err := filepath.EvalSymlinks(tmp); err == nil {
		tmp = resolved
	}
	w := &Workspace{ex: ex, tmp: tmp, base: seed.BaseCommit}
	if o.RepoDir != "" {
		if w.repoDir, err = filepath.Abs(o.RepoDir); err != nil {
			return w, err
		}
	} else {
		w.repoDir = filepath.Join(tmp, "clone")
		url := o.CloneURL
		if url == "" {
			url = "https://github.com/" + o.Repo + ".git"
		}
		if _, err := w.git(ctx, tmp, "clone", "--quiet", "--no-checkout", url, w.repoDir); err != nil {
			return w, err
		}
	}
	if err := w.ensureCommit(ctx, seed.BaseCommit); err != nil {
		return w, fmt.Errorf("base commit: %w", err)
	}
	if seed.Feature != nil && seed.Feature.MergeCommit != "" {
		// Best effort: without it there are simply no hidden tests.
		_ = w.ensureCommit(ctx, seed.Feature.MergeCommit)
	}
	return w, nil
}

// HasCommit reports whether the commit exists in the repository.
func (w *Workspace) HasCommit(ctx context.Context, commit string) bool {
	_, err := w.git(ctx, w.repoDir, "cat-file", "-e", commit+"^{commit}")
	return err == nil
}

func (w *Workspace) ensureCommit(ctx context.Context, commit string) error {
	if w.HasCommit(ctx, commit) {
		return nil
	}
	if _, err := w.git(ctx, w.repoDir, "fetch", "--quiet", "origin", commit); err != nil {
		return fmt.Errorf("%s is not in the repository and could not be fetched: %w", commit, err)
	}
	if !w.HasCommit(ctx, commit) {
		return fmt.Errorf("%s is not in the repository", commit)
	}
	return nil
}

// Worktree adds a fresh detached worktree at the base commit and returns its
// path. Close removes it.
func (w *Workspace) Worktree(ctx context.Context, name string) (string, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	dir := filepath.Join(w.tmp, name)
	if _, err := w.git(ctx, w.repoDir, "worktree", "add", "--detach", "--quiet", dir, w.base); err != nil {
		return "", err
	}
	w.trees = append(w.trees, dir)
	return dir, nil
}

// Close removes every worktree and the temp dir. The developer's clone is
// left as it was, minus our worktrees.
func (w *Workspace) Close() {
	w.mu.Lock()
	defer w.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	for _, t := range w.trees {
		_, _ = w.git(ctx, w.repoDir, "worktree", "remove", "--force", t)
	}
	w.trees = nil
	if w.repoDir != "" {
		if _, err := os.Stat(w.repoDir); err == nil {
			_, _ = w.git(ctx, w.repoDir, "worktree", "prune")
		}
	}
	_ = os.RemoveAll(w.tmp)
}

func (w *Workspace) git(ctx context.Context, dir string, args ...string) (string, error) {
	return git(ctx, w.ex, dir, args...)
}

func git(ctx context.Context, ex Executor, dir string, args ...string) (string, error) {
	res, err := ex.Run(ctx, Cmd{Dir: dir, Name: "git", Args: args, Timeout: gitTimeout,
		Env: []string{"GIT_TERMINAL_PROMPT=0"}})
	if err != nil {
		return "", fmt.Errorf("git %s: %w", args[0], err)
	}
	if res.ExitCode != 0 {
		return res.Stdout, fmt.Errorf("git %s: exit %d: %s", args[0], res.ExitCode, strings.TrimSpace(res.Stderr))
	}
	return res.Stdout, nil
}

// Patch stages everything in the worktree and returns the diff against base
// and the files it changes.
func Patch(ctx context.Context, ex Executor, dir, base string) (patch string, files []string, err error) {
	if _, err = git(ctx, ex, dir, "add", "-A"); err != nil {
		return
	}
	if patch, err = git(ctx, ex, dir, "diff", "--cached", base); err != nil {
		return
	}
	var names string
	if names, err = git(ctx, ex, dir, "diff", "--cached", "--name-only", base); err != nil {
		return
	}
	for _, f := range strings.Split(names, "\n") {
		if f = strings.TrimSpace(f); f != "" {
			files = append(files, f)
		}
	}
	return
}

// CheckoutFiles puts the files as they are at commit into the worktree (the
// PR's hidden tests). Files the commit doesn't have are skipped; it returns
// the ones it placed.
func CheckoutFiles(ctx context.Context, ex Executor, dir, commit string, files []string) []string {
	var placed []string
	for _, f := range files {
		if _, err := git(ctx, ex, dir, "checkout", commit, "--", f); err == nil {
			placed = append(placed, f)
		}
	}
	return placed
}

// CountPatchLines counts the lines a diff adds or removes.
func CountPatchLines(patch string) int {
	n := 0
	for _, l := range strings.Split(patch, "\n") {
		if (strings.HasPrefix(l, "+") && !strings.HasPrefix(l, "+++")) ||
			(strings.HasPrefix(l, "-") && !strings.HasPrefix(l, "---")) {
			n++
		}
	}
	return n
}
