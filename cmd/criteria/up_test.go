package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/juanfraherrero/criteria/internal/config"
)

// fakeDocker records every command `up` runs and answers like Docker would.
type fakeDocker struct {
	calls      []string
	noCompose  bool
	noDaemon   bool
	noPull     bool
	haveImages map[string]bool
	token      string
	archive    []byte
	saved      [][2]string
	installed  []string
	taken      map[int]bool
	works      bool
	opened     []string
	noRoles    bool
}

func (f *fakeDocker) env() upEnv {
	return upEnv{
		run: func(_ context.Context, name string, args ...string) ([]byte, error) {
			line := name + " " + strings.Join(args, " ")
			f.calls = append(f.calls, line)
			switch {
			case strings.HasPrefix(line, "docker compose version"):
				return nil, errors.New("no plugin")
			case strings.HasPrefix(line, "docker-compose version"):
				if f.noCompose {
					return nil, errors.New("not found")
				}
				return []byte("Docker Compose version 5"), nil
			case strings.HasPrefix(line, "docker info"):
				if f.noDaemon {
					return []byte("Cannot connect to the Docker daemon"), errors.New("exit 1")
				}
				return []byte("29.0"), nil
			case strings.HasPrefix(line, "docker image inspect"):
				if f.haveImages[args[len(args)-1]] {
					return nil, nil
				}
				return nil, errors.New("no such image")
			case strings.HasPrefix(line, "docker pull"):
				if f.noPull {
					return nil, errors.New("denied")
				}
				return nil, nil
			case strings.HasPrefix(line, "gh api user"):
				return []byte("octo-cat\n"), nil
			case strings.Contains(line, "from pg_roles"):
				if f.noRoles {
					return []byte("0\n"), nil
				}
				return []byte("2\n"), nil
			case strings.Contains(line, "admin.js init"):
				return []byte("organization  octo-cat (octo-cat)\nowner         octo-cat\ntoken         " + f.token + "\n"), nil
			}
			return nil, nil
		},
		free: func(port int, _ bool) bool { return !f.taken[port] },
		download: func(_ context.Context, url string, w io.Writer) error {
			f.calls = append(f.calls, "GET "+url)
			_, err := w.Write(f.archive)
			return err
		},
		installAgent: func(_ io.Writer, a string) error { f.installed = append(f.installed, a); return nil },
		hasAgent:     func(a string) bool { return true },
		saveServer: func(_ io.Writer, server, token string) error {
			f.saved = append(f.saved, [2]string{server, token})
			return nil
		},
		tokenWorks: func(string, string) bool { return f.works },
		healthy:    func(string) bool { return true },
		browser:    func(u string) error { f.opened = append(f.opened, u); return nil },
	}
}

func (f *fakeDocker) ran(sub string) bool {
	for _, c := range f.calls {
		if strings.Contains(c, sub) {
			return true
		}
	}
	return false
}

func withVersion(t *testing.T, v string) {
	old := version
	version = v
	t.Cleanup(func() { version = old })
}

func testToken(c byte) string { return "crt_" + strings.Repeat(string(c), 40) }

func TestUpStartsTheServerSavesItsTokenAndInstallsTheAgents(t *testing.T) {
	withVersion(t, "0.6.0")
	t.Setenv("CRITERIA_IMAGE", "")
	h := t.TempDir()
	f := &fakeDocker{token: testToken('a'), taken: map[int]bool{3400: true}}
	var out strings.Builder
	if err := up(context.Background(), f.env(), h, upOptions{}, &out); err != nil {
		t.Fatal(err)
	}

	dir := filepath.Join(h, "server")
	for _, p := range []string{"compose.yaml", "initdb/10-roles.sh"} {
		if _, err := os.Stat(filepath.Join(dir, p)); err != nil {
			t.Fatalf("%s not written: %v", p, err)
		}
	}
	env, err := readEnv(filepath.Join(dir, ".env"))
	if err != nil {
		t.Fatal(err)
	}
	if env["CRITERIA_API_PORT"] != "3401" || env["CRITERIA_API_BIND"] != "127.0.0.1" ||
		env["CRITERIA_PUBLIC_URL"] != "http://127.0.0.1:3401" || env["CRITERIA_DB_PORT"] != "55400" {
		t.Fatalf("env: %v", env)
	}
	if env["CRITERIA_IMAGE"] != "ghcr.io/juanfraherrero/criteria-server:0.6.0" {
		t.Fatalf("image: %q", env["CRITERIA_IMAGE"])
	}
	if len(env["CRITERIA_ADMIN_PASSWORD"]) != 48 || env["CRITERIA_ADMIN_PASSWORD"] == env["CRITERIA_WRITER_PASSWORD"] {
		t.Fatal("secrets aren't fresh and distinct")
	}
	if runtime.GOOS != "windows" {
		if fi, _ := os.Stat(filepath.Join(dir, ".env")); fi.Mode().Perm() != 0o600 {
			t.Fatalf(".env mode %v", fi.Mode().Perm())
		}
		// Postgres reads initdb/ as another user: a private folder is skipped
		// and the server's roles never get created.
		for p, want := range map[string]os.FileMode{"initdb": 0o755, "initdb/10-roles.sh": 0o755} {
			if fi, _ := os.Stat(filepath.Join(dir, p)); fi.Mode().Perm() != want {
				t.Fatalf("%s mode %v, want %v", p, fi.Mode().Perm(), want)
			}
		}
	}

	// Postgres, then the migrations, then the API, all in the criteria-up project.
	var order []string
	for _, c := range f.calls {
		if strings.HasPrefix(c, "docker-compose -p criteria-up") {
			for _, step := range []string{"--wait db", "run --rm migrate", "--wait api", "admin.js init --org octo-cat --owner octo-cat"} {
				if strings.Contains(c, step) {
					order = append(order, step)
				}
			}
		}
	}
	if strings.Join(order, "|") != "--wait db|run --rm migrate|--wait api|admin.js init --org octo-cat --owner octo-cat" {
		t.Fatalf("compose steps: %v\nall: %v", order, f.calls)
	}
	if len(f.saved) != 1 || f.saved[0] != [2]string{"http://127.0.0.1:3401", f.token} {
		t.Fatalf("saved: %v", f.saved)
	}
	if strings.Join(f.installed, ",") != "claude,codex" {
		t.Fatalf("installed: %v", f.installed)
	}
	for _, want := range []string{"http://127.0.0.1:3401/ui", f.token, "criteria down"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("output lacks %q:\n%s", want, out.String())
		}
	}
	if len(f.opened) != 1 || f.opened[0] != "http://127.0.0.1:3401/ui" {
		t.Fatalf("opened: %v", f.opened)
	}
}

func TestUpAgainKeepsTheSecretsAndAWorkingToken(t *testing.T) {
	withVersion(t, "0.6.0")
	t.Setenv("CRITERIA_IMAGE", "")
	h := t.TempDir()
	f := &fakeDocker{token: testToken('a')}
	if err := up(context.Background(), f.env(), h, upOptions{noBrowser: true}, io.Discard); err != nil {
		t.Fatal(err)
	}
	first, _ := readEnv(filepath.Join(h, "server", ".env"))
	if err := config.Save(h, config.Config{Server: first["CRITERIA_PUBLIC_URL"], Token: f.token}); err != nil {
		t.Fatal(err)
	}

	f2 := &fakeDocker{token: testToken('b'), works: true, haveImages: map[string]bool{"ghcr.io/juanfraherrero/criteria-server:0.6.0": true}}
	var out strings.Builder
	if err := up(context.Background(), f2.env(), h, upOptions{noBrowser: true}, &out); err != nil {
		t.Fatal(err)
	}
	second, _ := readEnv(filepath.Join(h, "server", ".env"))
	for _, k := range []string{"CRITERIA_ADMIN_PASSWORD", "CRITERIA_UI_SESSION_SECRET", "CRITERIA_API_PORT"} {
		if first[k] != second[k] {
			t.Fatalf("%s changed on a second run", k)
		}
	}
	if f2.ran("admin.js init") || f2.ran("docker pull") {
		t.Fatalf("second run made a new token or pulled again: %v", f2.calls)
	}
	if f2.saved[0][1] != f.token || strings.Contains(out.String(), f.token) {
		t.Fatalf("kept token not reused, or printed again: %v", f2.saved)
	}

	// A token the server no longer takes (its data was deleted) gets replaced.
	f3 := &fakeDocker{token: testToken('c'), haveImages: f2.haveImages}
	if err := up(context.Background(), f3.env(), h, upOptions{noBrowser: true}, io.Discard); err != nil {
		t.Fatal(err)
	}
	if f3.saved[0][1] != f3.token {
		t.Fatalf("a dead token was kept: %v", f3.saved)
	}
}

func TestUpBuildsTheReleaseSourceWhenThereIsNoImage(t *testing.T) {
	withVersion(t, "0.6.0")
	t.Setenv("CRITERIA_IMAGE", "")
	h := t.TempDir()
	f := &fakeDocker{token: testToken('a'), noPull: true, archive: sourceArchive(t, map[string]string{
		"criteria-0.6.0/README.md":         "readme",
		"criteria-0.6.0/server/Dockerfile": "FROM node",
		"criteria-0.6.0/server/src/a.ts":   "x",
	})}
	if err := up(context.Background(), f.env(), h, upOptions{noBrowser: true, noInstall: true}, io.Discard); err != nil {
		t.Fatal(err)
	}
	if !f.ran("GET https://github.com/juanfraherrero/criteria/archive/refs/tags/v0.6.0.tar.gz") {
		t.Fatalf("didn't download the release source: %v", f.calls)
	}
	if !f.ran("docker build -t criteria-server:0.6.0 " + filepath.Join(h, "server", "src", "server")) {
		t.Fatalf("didn't build it: %v", f.calls)
	}
	env, _ := readEnv(filepath.Join(h, "server", ".env"))
	if env["CRITERIA_IMAGE"] != "criteria-server:0.6.0" {
		t.Fatalf("image: %q", env["CRITERIA_IMAGE"])
	}
	if len(f.installed) != 0 {
		t.Fatalf("--no-install installed: %v", f.installed)
	}
}

func TestUpCreatesTheRolesWhenPostgresSkippedInitdb(t *testing.T) {
	t.Setenv("CRITERIA_IMAGE", "img:test")
	f := &fakeDocker{token: testToken('a'), noRoles: true}
	if err := up(context.Background(), f.env(), t.TempDir(), upOptions{noBrowser: true, noInstall: true}, io.Discard); err != nil {
		t.Fatal(err)
	}
	var roles, migrate int
	for i, c := range f.calls {
		if strings.Contains(c, "exec -T db sh -c") && strings.Contains(c, "CREATE ROLE") {
			roles = i
		}
		if strings.Contains(c, "run --rm migrate") {
			migrate = i
		}
	}
	if roles == 0 || migrate < roles {
		t.Fatalf("roles not created before migrating: %v", f.calls)
	}
	f = &fakeDocker{token: testToken('a')}
	if err := up(context.Background(), f.env(), t.TempDir(), upOptions{noBrowser: true, noInstall: true}, io.Discard); err != nil {
		t.Fatal(err)
	}
	if f.ran("exec -T db sh -c") {
		t.Fatal("created roles that existed")
	}
}

func TestADevelopmentBinaryBuildsMain(t *testing.T) {
	withVersion(t, "dev")
	t.Setenv("CRITERIA_IMAGE", "")
	h := t.TempDir()
	f := &fakeDocker{token: testToken('a'), archive: sourceArchive(t, map[string]string{"criteria-main/server/Dockerfile": "FROM node"})}
	if err := up(context.Background(), f.env(), h, upOptions{noBrowser: true, noInstall: true}, io.Discard); err != nil {
		t.Fatal(err)
	}
	if f.ran("docker pull") || !f.ran("archive/refs/heads/main.tar.gz") || !f.ran("docker build -t criteria-server:main") {
		t.Fatalf("calls: %v", f.calls)
	}
}

func TestExtractServerRefusesPathsOutsideIt(t *testing.T) {
	dst := t.TempDir()
	err := extractServer(bytes.NewReader(sourceArchive(t, map[string]string{
		"criteria-x/server/../../evil": "x",
	})), dst)
	if err == nil {
		t.Fatal("extracted a path outside server/")
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(dst), "evil")); err == nil {
		t.Fatal("wrote outside dst")
	}
}

func TestUpOpenListensOnTheNetworkAndSaysHowToJoin(t *testing.T) {
	withVersion(t, "0.6.0")
	t.Setenv("CRITERIA_IMAGE", "img:test")
	h := t.TempDir()
	f := &fakeDocker{token: testToken('a')}
	var out strings.Builder
	if err := up(context.Background(), f.env(), h, upOptions{open: true, port: 3999, noBrowser: true, noInstall: true}, &out); err != nil {
		t.Fatal(err)
	}
	env, _ := readEnv(filepath.Join(h, "server", ".env"))
	if env["CRITERIA_API_BIND"] != "0.0.0.0" || env["CRITERIA_API_PORT"] != "3999" || env["CRITERIA_IMAGE"] != "img:test" {
		t.Fatalf("env: %v", env)
	}
	if !strings.Contains(out.String(), "CRITERIA_SERVER="+env["CRITERIA_PUBLIC_URL"]+" sh") || !strings.Contains(out.String(), "Plain HTTP") {
		t.Fatalf("output:\n%s", out.String())
	}
}

func TestUpExplainsWhatIsMissing(t *testing.T) {
	h := t.TempDir()
	err := up(context.Background(), (&fakeDocker{noCompose: true}).env(), h, upOptions{}, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "Docker with Compose is required") {
		t.Fatalf("no compose: %v", err)
	}
	err = up(context.Background(), (&fakeDocker{noDaemon: true}).env(), h, upOptions{}, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "Docker isn't running") {
		t.Fatalf("no daemon: %v", err)
	}
	f := &fakeDocker{taken: map[int]bool{4000: true}}
	err = up(context.Background(), f.env(), h, upOptions{port: 4000}, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "port 4000 is taken") {
		t.Fatalf("taken port: %v", err)
	}
}

func TestDownKeepsTheDataUnlessPurged(t *testing.T) {
	t.Setenv("CRITERIA_IMAGE", "img:test")
	h := t.TempDir()
	if err := down(context.Background(), (&fakeDocker{}).env(), h, false, io.Discard); err == nil {
		t.Fatal("down without a server should say so")
	}
	f := &fakeDocker{token: testToken('a')}
	if err := up(context.Background(), f.env(), h, upOptions{noBrowser: true, noInstall: true}, io.Discard); err != nil {
		t.Fatal(err)
	}
	f = &fakeDocker{}
	if err := down(context.Background(), f.env(), h, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	if !f.ran("criteria-up") || f.ran(" down -v") {
		t.Fatalf("down: %v", f.calls)
	}
	if _, err := os.Stat(filepath.Join(h, "server", ".env")); err != nil {
		t.Fatal("down deleted the settings")
	}
	f = &fakeDocker{}
	if err := down(context.Background(), f.env(), h, true, io.Discard); err != nil {
		t.Fatal(err)
	}
	if !f.ran(" down -v") {
		t.Fatalf("purge kept the volume: %v", f.calls)
	}
	if _, err := os.Stat(filepath.Join(h, "server", ".env")); !os.IsNotExist(err) {
		t.Fatal("purge kept .env")
	}
}

func TestParseTokenReadsInitsOutput(t *testing.T) {
	tok := testToken('z')
	out := "organization  Acme (acme)\nowner         me\ntoken         " + tok + "\n\nThe token is shown once…\n  criteria install --server X --token " + tok + "\n"
	if got := parseToken([]byte(out)); got != tok {
		t.Fatalf("got %q", got)
	}
	if parseToken([]byte("error: no such org")) != "" {
		t.Fatal("found a token in an error")
	}
}

func sourceArchive(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range files {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(body)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		tw.Write([]byte(body))
	}
	tw.Close()
	gz.Close()
	return buf.Bytes()
}
