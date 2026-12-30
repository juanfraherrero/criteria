package main

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/deploy"
	"github.com/juanfraherrero/criteria/internal/config"
)

// `criteria up` runs a Criteria server on this machine with Docker and points
// this machine's agents at it: one command from nothing to recording. The
// server's files live in CRITERIA_HOME/server (compose.yaml, initdb, .env);
// its data in the Docker volume of the compose project `criteria-up`.
// `criteria down` stops it (`--purge` also deletes the data).

const (
	upProject   = "criteria-up"
	imageRepo   = "ghcr.io/juanfraherrero/criteria-server"
	sourceRepo  = "juanfraherrero/criteria"
	apiPortFrom = 3400
	dbPortFrom  = 55400
	portTries   = 100
)

// upEnv is what `up` needs from the outside world; tests replace it.
type upEnv struct {
	// run executes a program and returns its combined output.
	run func(ctx context.Context, name string, args ...string) ([]byte, error)
	// free says whether a TCP port can be listened on.
	free func(port int, open bool) bool
	// download fetches a URL into w.
	download func(ctx context.Context, url string, w io.Writer) error
	// installAgent runs `criteria install --agent NAME`.
	installAgent func(out io.Writer, agent string) error
	// hasAgent says whether an agent is on this machine.
	hasAgent func(agent string) bool
	// saveServer saves the server and token in config.json.
	saveServer func(out io.Writer, server, token string) error
	// tokenWorks says whether the server at url accepts token.
	tokenWorks func(url, token string) bool
	// healthy says whether the server at url answers /health.
	healthy func(url string) bool
	browser func(url string) error
}

func realUpEnv() upEnv {
	return upEnv{
		run: func(ctx context.Context, name string, args ...string) ([]byte, error) {
			return exec.CommandContext(ctx, name, args...).CombinedOutput()
		},
		free: portFree,
		download: func(ctx context.Context, url string, w io.Writer) error {
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
			if err != nil {
				return err
			}
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				return err
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				return fmt.Errorf("GET %s: %s", url, resp.Status)
			}
			_, err = io.Copy(w, resp.Body)
			return err
		},
		installAgent: func(out io.Writer, agent string) error {
			return runSettings("install", []string{"--agent", agent}, out)
		},
		hasAgent: func(agent string) bool {
			if _, err := exec.LookPath(agent); err == nil {
				return true
			}
			u, err := os.UserHomeDir()
			if err != nil {
				return false
			}
			_, err = os.Stat(filepath.Join(u, "."+agent))
			return err == nil
		},
		saveServer: saveServer,
		tokenWorks: func(url, token string) bool {
			_, status := whoAmI(config.Config{Server: url, Token: token})
			return status == http.StatusOK
		},
		healthy: func(url string) bool {
			c := http.Client{Timeout: 3 * time.Second}
			resp, err := c.Get(url + "/health")
			if err != nil {
				return false
			}
			resp.Body.Close()
			return resp.StatusCode == http.StatusOK
		},
		browser: openBrowser,
	}
}

func portFree(port int, open bool) bool {
	hosts := []string{"127.0.0.1"}
	if open {
		hosts = append(hosts, "0.0.0.0")
	}
	for _, h := range hosts {
		l, err := net.Listen("tcp", net.JoinHostPort(h, strconv.Itoa(port)))
		if err != nil {
			return false
		}
		l.Close()
	}
	return true
}

type upOptions struct {
	port      int
	open      bool
	org       string
	owner     string
	source    string
	noInstall bool
	noBrowser bool
}

func runUp(args []string, out io.Writer) error {
	fl := flag.NewFlagSet("up", flag.ContinueOnError)
	var o upOptions
	fl.IntVar(&o.port, "port", 0, fmt.Sprintf("the server's port (default: the first free one from %d)", apiPortFrom))
	fl.BoolVar(&o.open, "open", false, "listen on every interface (plain HTTP: your private network only), so other machines can join")
	fl.StringVar(&o.org, "org", "", "the organization's name (default: your GitHub login)")
	fl.StringVar(&o.owner, "owner", "", "your GitHub login (default: from gh or git config, else your user name)")
	fl.StringVar(&o.source, "source", "", "build the server image from this checkout of the repo instead of the release's")
	fl.BoolVar(&o.noInstall, "no-install", false, "start the server only; don't touch Claude Code or Codex settings")
	fl.BoolVar(&o.noBrowser, "no-browser", false, "don't open the UI")
	if err := fl.Parse(args); err != nil {
		return err
	}
	h, err := home()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	return up(ctx, realUpEnv(), h, o, out)
}

func runDown(args []string, out io.Writer) error {
	fl := flag.NewFlagSet("down", flag.ContinueOnError)
	purge := fl.Bool("purge", false, "also delete the server's data (every recorded session) and its settings: can't be undone")
	if err := fl.Parse(args); err != nil {
		return err
	}
	h, err := home()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	return down(ctx, realUpEnv(), h, *purge, out)
}

// composeCmd finds Docker Compose: the docker plugin or the standalone binary.
func composeCmd(ctx context.Context, e upEnv) ([]string, error) {
	if _, err := e.run(ctx, "docker", "compose", "version"); err == nil {
		return []string{"docker", "compose"}, nil
	}
	if _, err := e.run(ctx, "docker-compose", "version"); err == nil {
		return []string{"docker-compose"}, nil
	}
	return nil, errors.New("Docker with Compose is required: https://docs.docker.com/get-docker/")
}

type composer struct {
	e    upEnv
	cmd  []string
	dir  string
	envf string
}

func (c composer) run(ctx context.Context, args ...string) ([]byte, error) {
	all := append(append([]string{}, c.cmd[1:]...), "-p", upProject,
		"-f", filepath.Join(c.dir, "compose.yaml"), "--env-file", c.envf)
	all = append(all, args...)
	b, err := c.e.run(ctx, c.cmd[0], all...)
	if err != nil {
		return b, fmt.Errorf("%s %s: %w\n%s", strings.Join(c.cmd, " "), strings.Join(args, " "), err, tail(b, 20))
	}
	return b, nil
}

func tail(b []byte, lines int) string {
	ls := strings.Split(strings.TrimRight(string(b), "\n"), "\n")
	if len(ls) > lines {
		ls = ls[len(ls)-lines:]
	}
	return strings.Join(ls, "\n")
}

func up(ctx context.Context, e upEnv, h string, o upOptions, out io.Writer) error {
	cmd, err := composeCmd(ctx, e)
	if err != nil {
		return err
	}
	if b, err := e.run(ctx, "docker", "info", "--format", "{{.ServerVersion}}"); err != nil {
		return fmt.Errorf("Docker isn't running (start Docker Desktop, Colima or the docker service): %s", strings.TrimSpace(tail(b, 3)))
	}

	dir := filepath.Join(h, "server")
	if err := writeDeployFiles(dir); err != nil {
		return err
	}
	envf := filepath.Join(dir, ".env")
	env, fresh, err := serverEnv(e, envf, o)
	if err != nil {
		return err
	}

	image, err := serverImage(ctx, e, dir, o.source, out)
	if err != nil {
		return err
	}
	if env["CRITERIA_IMAGE"] != image {
		env["CRITERIA_IMAGE"] = image
		if err := writeEnv(envf, env); err != nil {
			return err
		}
	}

	c := composer{e: e, cmd: cmd, dir: dir, envf: envf}
	fmt.Fprintln(out, "starting Postgres…")
	if _, err := c.run(ctx, "up", "-d", "--no-build", "--wait", "db"); err != nil {
		return err
	}
	if err := ensureRoles(ctx, c); err != nil {
		return err
	}
	fmt.Fprintln(out, "migrating…")
	if _, err := c.run(ctx, "run", "--rm", "migrate"); err != nil {
		return err
	}
	fmt.Fprintln(out, "starting the API…")
	if _, err := c.run(ctx, "up", "-d", "--no-build", "--wait", "api"); err != nil {
		return err
	}

	url := env["CRITERIA_PUBLIC_URL"]
	local := "http://127.0.0.1:" + env["CRITERIA_API_PORT"]

	// This machine's token: kept when it still works here, else a new one.
	saved, _ := config.Load(h)
	token := ""
	if saved.Server == url && config.IsAPIToken(saved.Token) && !fresh && e.tokenWorks(local, saved.Token) {
		token = saved.Token
	}
	newToken := false
	if token == "" {
		owner := o.owner
		if owner == "" {
			owner = detectLogin(ctx, e)
		}
		org := o.org
		if org == "" {
			org = owner
		}
		b, err := c.run(ctx, "exec", "-T", "api", "node", "dist/admin.js", "init", "--org", org, "--owner", owner)
		if err != nil {
			return err
		}
		if token = parseToken(b); token == "" {
			return fmt.Errorf("the server created no token:\n%s", tail(b, 10))
		}
		newToken = true
	}
	if err := e.saveServer(out, url, token); err != nil {
		return err
	}

	var agents []string
	if !o.noInstall {
		for _, a := range []string{"claude", "codex"} {
			if e.hasAgent(a) {
				agents = append(agents, a)
			}
		}
		if len(agents) == 0 {
			agents = []string{"claude"}
		}
		for _, a := range agents {
			if err := e.installAgent(out, a); err != nil {
				return fmt.Errorf("install for %s: %w", a, err)
			}
		}
	}

	fmt.Fprintf(out, "\nCriteria is running at %s\n\n", url)
	fmt.Fprintf(out, "  UI        %s/ui\n", url)
	if newToken {
		fmt.Fprintf(out, "  token     %s   ← sign in to the UI with it (also saved in %s)\n", token, filepath.Join(h, "config.json"))
	} else {
		fmt.Fprintf(out, "  token     sign in to the UI with the token in %s\n", filepath.Join(h, "config.json"))
	}
	fmt.Fprintf(out, "  data      Docker volume %s_pgdata; settings in %s\n", upProject, dir)
	if len(agents) > 0 {
		fmt.Fprintf(out, "  recording %s sessions from now on (restart open ones)\n", strings.Join(agents, " and "))
	}
	if env["CRITERIA_API_BIND"] == "0.0.0.0" {
		fmt.Fprintf(out, "\nOthers on your network join with:\n  curl -fsSL https://raw.githubusercontent.com/%s/main/install.sh | CRITERIA_SERVER=%s sh\n", sourceRepo, url)
		fmt.Fprintln(out, "Plain HTTP: records hold prompts and secrets. Only on a network you trust.")
	}
	fmt.Fprintln(out, "\nIt starts again with Docker. Stop it: criteria down. Insights: criteria analyze (docs/insight-pipeline.md).")
	if !o.noBrowser && e.healthy(local) {
		_ = e.browser(local + "/ui")
	}
	return nil
}

// ensureRoles creates the app's database roles when Postgres's first start
// didn't: it skips initdb/ when the folder doesn't reach its container, as
// with Colima or Docker Desktop and a CRITERIA_HOME outside the shared
// folders. The script reads the passwords from the container's environment.
func ensureRoles(ctx context.Context, c composer) error {
	b, err := c.run(ctx, "exec", "-T", "db", "psql", "-U", "criteria_admin", "-d", "criteria", "-tAc",
		"select count(*) from pg_roles where rolname in ('criteria_writer','thought_writer')")
	if err != nil {
		return err
	}
	if strings.TrimSpace(string(b)) != "0" {
		return nil
	}
	script, err := deploy.Files.ReadFile("initdb/10-roles.sh")
	if err != nil {
		return err
	}
	_, err = c.run(ctx, "exec", "-T", "db", "sh", "-c", string(script))
	return err
}

func down(ctx context.Context, e upEnv, h string, purge bool, out io.Writer) error {
	dir := filepath.Join(h, "server")
	envf := filepath.Join(dir, ".env")
	if _, err := os.Stat(envf); err != nil {
		return fmt.Errorf("no server from criteria up here (%s)", dir)
	}
	if err := writeDeployFiles(dir); err != nil {
		return err
	}
	cmd, err := composeCmd(ctx, e)
	if err != nil {
		return err
	}
	c := composer{e: e, cmd: cmd, dir: dir, envf: envf}
	args := []string{"down"}
	if purge {
		args = append(args, "-v")
	}
	if _, err := c.run(ctx, args...); err != nil {
		return err
	}
	if !purge {
		fmt.Fprintln(out, "stopped; the data is kept (criteria up starts it again)")
		return nil
	}
	if err := os.Remove(envf); err != nil {
		return err
	}
	fmt.Fprintln(out, "stopped and deleted the server's data and settings")
	return nil
}

// writeDeployFiles writes the embedded compose.yaml and initdb scripts. They
// come with the binary, so a new criteria brings its new compose file.
func writeDeployFiles(dir string) error {
	return fs.WalkDir(deploy.Files, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		dst := filepath.Join(dir, filepath.FromSlash(p))
		// Readable by everyone: Postgres runs initdb/ as its own user inside
		// the container, and skips a folder it can't read. No secret here.
		if d.IsDir() {
			if err := os.MkdirAll(dst, 0o755); err != nil {
				return err
			}
			return os.Chmod(dst, 0o755)
		}
		b, err := deploy.Files.ReadFile(p)
		if err != nil {
			return err
		}
		mode := os.FileMode(0o644)
		if strings.HasSuffix(p, ".sh") {
			mode = 0o755 // run by Postgres's entrypoint
		}
		if err := os.WriteFile(dst, b, mode); err != nil {
			return err
		}
		return os.Chmod(dst, mode)
	})
}

// serverEnv reads CRITERIA_HOME/server/.env, or writes a new one with fresh
// secrets and free ports. fresh is true when it was just written.
func serverEnv(e upEnv, envf string, o upOptions) (map[string]string, bool, error) {
	if env, err := readEnv(envf); err == nil {
		if o.port != 0 && env["CRITERIA_API_PORT"] != strconv.Itoa(o.port) {
			return nil, false, fmt.Errorf("this server already runs on port %s; to change it: criteria down --purge, then criteria up --port %d", env["CRITERIA_API_PORT"], o.port)
		}
		return env, false, nil
	} else if !errors.Is(err, fs.ErrNotExist) {
		return nil, false, err
	}
	port := o.port
	if port == 0 {
		port = firstFree(e, apiPortFrom, o.open)
	} else if !e.free(port, o.open) {
		return nil, false, fmt.Errorf("port %d is taken: pass another with --port", port)
	}
	if port == 0 {
		return nil, false, fmt.Errorf("no free port from %d: pass one with --port", apiPortFrom)
	}
	dbPort := firstFree(e, dbPortFrom, false)
	if dbPort == 0 {
		return nil, false, fmt.Errorf("no free port for Postgres from %d", dbPortFrom)
	}
	bind, public := "127.0.0.1", fmt.Sprintf("http://127.0.0.1:%d", port)
	if o.open {
		bind = "0.0.0.0"
		if ip := lanIP(); ip != "" {
			public = fmt.Sprintf("http://%s:%d", ip, port)
		}
	}
	env := map[string]string{
		"CRITERIA_ADMIN_PASSWORD":    secretHex(),
		"CRITERIA_WRITER_PASSWORD":   secretHex(),
		"CRITERIA_READER_PASSWORD":   secretHex(),
		"CRITERIA_DB_PORT":           strconv.Itoa(dbPort),
		"CRITERIA_PUBLIC_URL":        public,
		"CRITERIA_API_BIND":          bind,
		"CRITERIA_API_PORT":          strconv.Itoa(port),
		"CRITERIA_UI_SESSION_SECRET": secretHex(),
	}
	if err := writeEnv(envf, env); err != nil {
		return nil, false, err
	}
	return env, true, nil
}

func firstFree(e upEnv, from int, open bool) int {
	for p := from; p < from+portTries; p++ {
		if e.free(p, open) {
			return p
		}
	}
	return 0
}

// lanIP is this machine's address on its network, for --open.
func lanIP() string {
	c, err := net.Dial("udp", "192.0.2.1:9") // no packet is sent
	if err != nil {
		return ""
	}
	defer c.Close()
	if a, ok := c.LocalAddr().(*net.UDPAddr); ok {
		return a.IP.String()
	}
	return ""
}

func secretHex() string {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// envKeys is the order .env is written in; other keys follow, sorted.
var envKeys = []string{
	"CRITERIA_IMAGE",
	"CRITERIA_ADMIN_PASSWORD", "CRITERIA_WRITER_PASSWORD", "CRITERIA_READER_PASSWORD",
	"CRITERIA_DB_PORT", "CRITERIA_PUBLIC_URL", "CRITERIA_API_BIND", "CRITERIA_API_PORT",
	"CRITERIA_UI_SESSION_SECRET", "CRITERIA_UI_PASSWORD_HASH",
	"CRITERIA_ANTHROPIC_API_KEY", "CRITERIA_VOYAGE_API_KEY", "CRITERIA_GITHUB_TOKEN",
}

func writeEnv(path string, env map[string]string) error {
	var b strings.Builder
	b.WriteString("# Written by `criteria up`. Private: it holds the database passwords.\n")
	b.WriteString("# Optional keys for the analysis: CRITERIA_ANTHROPIC_API_KEY, CRITERIA_VOYAGE_API_KEY,\n")
	b.WriteString("# CRITERIA_GITHUB_TOKEN (then run criteria up again).\n")
	seen := map[string]bool{}
	for _, k := range envKeys {
		seen[k] = true
		b.WriteString(k + "=" + env[k] + "\n")
	}
	var rest []string
	for k := range env {
		if !seen[k] {
			rest = append(rest, k)
		}
	}
	sort.Strings(rest)
	for _, k := range rest {
		b.WriteString(k + "=" + env[k] + "\n")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(b.String()), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func readEnv(path string) (map[string]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	env := map[string]string{}
	s := bufio.NewScanner(f)
	for s.Scan() {
		line := strings.TrimSpace(s.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if k, v, ok := strings.Cut(line, "="); ok {
			env[strings.TrimSpace(k)] = strings.TrimSpace(v)
		}
	}
	return env, s.Err()
}

var tokenLine = regexp.MustCompile(`(?m)^token\s+(crt_\S+)`)

// parseToken reads the owner's token from `admin.js init`'s output.
func parseToken(b []byte) string {
	if m := tokenLine.FindSubmatch(b); m != nil {
		return string(m[1])
	}
	return ""
}

var loginRe = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$`)

// detectLogin guesses the owner's GitHub login: gh, then git config, then
// the user name. Only the name of the organization's owner: nothing is sent
// to GitHub with it.
func detectLogin(ctx context.Context, e upEnv) string {
	try := func(name string, args ...string) string {
		b, err := e.run(ctx, name, args...)
		if err != nil {
			return ""
		}
		s := strings.TrimSpace(string(b))
		if loginRe.MatchString(s) {
			return s
		}
		return ""
	}
	if s := try("gh", "api", "user", "--jq", ".login"); s != "" {
		return s
	}
	if s := try("git", "config", "--global", "github.user"); s != "" {
		return s
	}
	for _, k := range []string{"USER", "USERNAME"} {
		if s := strings.Map(func(r rune) rune {
			if r == '-' || r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' {
				return r
			}
			return -1
		}, os.Getenv(k)); loginRe.MatchString(s) {
			return s
		}
	}
	return "me"
}

// serverImage picks the server's Docker image: CRITERIA_IMAGE, a build of
// --source, the release's published image, or else a build of the
// release's source (main for a development binary).
func serverImage(ctx context.Context, e upEnv, dir, source string, out io.Writer) (string, error) {
	if v := os.Getenv("CRITERIA_IMAGE"); v != "" {
		return v, nil
	}
	if source != "" {
		abs, err := filepath.Abs(filepath.Join(source, "server"))
		if err != nil {
			return "", err
		}
		if _, err := os.Stat(filepath.Join(abs, "Dockerfile")); err != nil {
			return "", fmt.Errorf("--source: no server/Dockerfile in %s", source)
		}
		tag := "criteria-server:source"
		fmt.Fprintf(out, "building the server image from %s (a few minutes the first time)…\n", abs)
		if b, err := e.run(ctx, "docker", "build", "-t", tag, abs); err != nil {
			return "", fmt.Errorf("docker build: %w\n%s", err, tail(b, 20))
		}
		return tag, nil
	}
	released := version != "dev" && !strings.Contains(version, "SNAPSHOT")
	if released {
		img := imageRepo + ":" + version
		if _, err := e.run(ctx, "docker", "image", "inspect", img); err == nil {
			return img, nil
		}
		fmt.Fprintf(out, "pulling %s…\n", img)
		if _, err := e.run(ctx, "docker", "pull", img); err == nil {
			return img, nil
		}
		fmt.Fprintln(out, "no published image; building it from the release's source instead")
	}
	ref, tag := "refs/heads/main", "criteria-server:main"
	if released {
		ref, tag = "refs/tags/v"+version, "criteria-server:"+version
		if _, err := e.run(ctx, "docker", "image", "inspect", tag); err == nil {
			return tag, nil
		}
	}
	src := filepath.Join(dir, "src")
	if err := os.RemoveAll(src); err != nil {
		return "", err
	}
	url := fmt.Sprintf("https://github.com/%s/archive/%s.tar.gz", sourceRepo, ref)
	fmt.Fprintf(out, "downloading %s…\n", url)
	var buf bytes.Buffer
	if err := e.download(ctx, url, &buf); err != nil {
		return "", err
	}
	if err := extractServer(&buf, src); err != nil {
		return "", err
	}
	fmt.Fprintln(out, "building the server image (a few minutes the first time)…")
	if b, err := e.run(ctx, "docker", "build", "-t", tag, filepath.Join(src, "server")); err != nil {
		return "", fmt.Errorf("docker build: %w\n%s", err, tail(b, 20))
	}
	_ = os.RemoveAll(src)
	return tag, nil
}

// extractServer writes the server/ folder of a GitHub source archive
// (<repo>-<ref>/server/...) to dst/server, refusing paths that leave dst.
func extractServer(r io.Reader, dst string) error {
	gz, err := gzip.NewReader(r)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	found := false
	for {
		hd, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		name := path.Clean(hd.Name)
		_, rest, ok := strings.Cut(name, "/")
		if !ok || (rest != "server" && !strings.HasPrefix(rest, "server/")) {
			continue
		}
		if strings.Contains(rest, "..") {
			return fmt.Errorf("unsafe path in the archive: %s", hd.Name)
		}
		target := filepath.Join(dst, filepath.FromSlash(rest))
		switch hd.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			f, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(hd.Mode)&0o755|0o600)
			if err != nil {
				return err
			}
			_, err = io.Copy(f, tr)
			f.Close()
			if err != nil {
				return err
			}
			found = true
		}
	}
	if !found {
		return errors.New("the source archive has no server/ folder")
	}
	return nil
}
