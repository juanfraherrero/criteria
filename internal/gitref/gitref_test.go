package gitref

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func git(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_SYSTEM="+os.DevNull,
		"GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@example.test", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@example.test")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

func TestReadARepository(t *testing.T) {
	dir := t.TempDir()
	git(t, dir, "init", "-q", "-b", "feat/export")
	git(t, dir, "remote", "add", "origin", "git@github.com:acme/shop.git")
	if r := Read(dir); !r.Empty() {
		t.Fatalf("no commits yet: got %+v, want nothing", r)
	}
	os.WriteFile(filepath.Join(dir, "a"), []byte("a"), 0o600)
	git(t, dir, "add", "a")
	git(t, dir, "commit", "-q", "-m", "a")
	r := Read(dir)
	if r.Repo != "acme/shop" || r.Branch != "feat/export" || len(r.Commit) != 40 {
		t.Fatalf("got %+v", r)
	}
}

func TestReadOutsideARepository(t *testing.T) {
	if r := Read(t.TempDir()); !r.Empty() {
		t.Fatalf("got %+v, want empty", r)
	}
	if r := Read(""); !r.Empty() {
		t.Fatalf("no dir: got %+v", r)
	}
}

func TestRepoName(t *testing.T) {
	for url, want := range map[string]string{
		"git@github.com:juanfraherrero/criteria.git":       "juanfraherrero/criteria",
		"https://github.com/juanfraherrero/criteria":       "juanfraherrero/criteria",
		"https://github.com/juanfraherrero/criteria.git\n": "juanfraherrero/criteria",
		"ssh://git@github.com/o/r.git":                     "o/r",
		"":                                                 "",
	} {
		if got := RepoName(url); got != want {
			t.Errorf("RepoName(%q) = %q, want %q", url, got, want)
		}
	}
}
