// Package gitref reads where a working directory stands in git: the
// repository (owner/name of its origin remote), the branch and the commit.
// The server links sessions to pull requests by them.
package gitref

import (
	"context"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// Ref is a directory's place in git. Empty fields are unknown.
type Ref struct {
	Repo   string `json:"repo,omitempty"`   // owner/name of the origin remote
	Branch string `json:"branch,omitempty"` // "HEAD" when detached
	Commit string `json:"commit,omitempty"`
}

// Empty is true when nothing is known (not a repository, or git missing).
func (r Ref) Empty() bool { return r == Ref{} }

// perCall bounds each git call: the hooks that read a Ref are sync.
const perCall = 500 * time.Millisecond

// Read returns dir's Ref, or an empty one when it isn't a repository or git
// takes too long. Two git calls at most.
func Read(dir string) Ref {
	if dir == "" {
		return Ref{}
	}
	run := func(args ...string) []string {
		ctx, cancel := context.WithTimeout(context.Background(), perCall)
		defer cancel()
		out, err := exec.CommandContext(ctx, "git", append([]string{"-C", dir}, args...)...).Output()
		if err != nil {
			return nil
		}
		return strings.Fields(string(out))
	}
	var r Ref
	// --abbrev-ref applies to the arguments after it: the commit, then the branch.
	if out := run("rev-parse", "HEAD", "--abbrev-ref", "HEAD"); len(out) == 2 {
		r.Commit, r.Branch = out[0], out[1]
	} else {
		return Ref{} // not a repository, or one without commits
	}
	if out := run("remote", "get-url", "origin"); len(out) == 1 {
		r.Repo = RepoName(out[0])
	}
	return r
}

var remote = regexp.MustCompile(`[:/]([^/:]+)/([^/]+?)(?:\.git)?/?$`)

// RepoName turns a remote URL (ssh or https) into owner/name.
func RepoName(url string) string {
	m := remote.FindStringSubmatch(strings.TrimSpace(url))
	if m == nil {
		return ""
	}
	return m[1] + "/" + m[2]
}
