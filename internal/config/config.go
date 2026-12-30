// Package config is where Criteria sends its records, and who it is: the
// server's URL and token (config.json, written by `criteria install --server`),
// and the installation's ID, generated once.
package config

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	File             = "config.json"
	InstallationFile = "installation-id"
)

// Config is what Criteria needs to send records. An empty Server means it
// doesn't send: records stay in the spool.
type Config struct {
	Server string `json:"server,omitempty"` // e.g. https://criteria.acme.dev
	Token  string `json:"token,omitempty"`  // a personal API token (crt_…)
	// Who the token is, as the server said at `criteria login`: shown by
	// `criteria status`; a different organization starts a new installation.
	Organization string `json:"organization,omitempty"` // the organization's slug
	User         string `json:"user,omitempty"`         // the user's login
}

// Sends reports whether a server is configured.
func (c Config) Sends() bool { return c.Server != "" }

// Load reads config.json from home; CRITERIA_SERVER and CRITERIA_TOKEN override
// it (a CI runner or a sandbox sets them instead of running install). A
// missing file is an empty Config.
func Load(home string) (Config, error) {
	var c Config
	b, err := os.ReadFile(filepath.Join(home, File))
	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		return c, err
	default:
		if err := json.Unmarshal(b, &c); err != nil {
			return c, fmt.Errorf("%s: %w", filepath.Join(home, File), err)
		}
	}
	if v := os.Getenv("CRITERIA_SERVER"); v != "" {
		c.Server = v
	}
	if v := os.Getenv("CRITERIA_TOKEN"); v != "" {
		c.Token = v
	}
	c.Server = strings.TrimRight(c.Server, "/")
	return c, nil
}

// Validate checks a Config before it's saved: an http(s) URL and a token the
// server will take (at least 32 characters).
func (c Config) Validate() error {
	if err := ValidateServer(c.Server); err != nil {
		return err
	}
	if !IsAPIToken(c.Token) {
		return errors.New("--token must be a Criteria API token (crt_…, from `criteria login` or the server's settings)")
	}
	return nil
}

// ValidateServer: an http:// or https:// URL with a host.
func ValidateServer(server string) error {
	u, err := url.Parse(server)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("--server must be an http:// or https:// URL, got %q", server)
	}
	return nil
}

var apiToken = regexp.MustCompile(`^crt_[0-9A-Za-z]{40}$`)

// IsAPIToken: a personal API token as the server issues them (crt_ + 40
// base62). The shared tokens of servers from before organizations aren't.
func IsAPIToken(s string) bool { return apiToken.MatchString(s) }

// Save writes config.json, readable only by this user: it holds the token.
func Save(home string, c Config) error {
	if err := os.MkdirAll(home, 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	tmp := filepath.Join(home, File+".tmp")
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(home, File))
}

var uuidRE = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// InstallationID is the ID for this installation, created on first use
// and kept in home. Deleting the file makes a new installation on the server.
func InstallationID(home string) (string, error) {
	path := filepath.Join(home, InstallationFile)
	if b, err := os.ReadFile(path); err == nil {
		if id := strings.TrimSpace(string(b)); uuidRE.MatchString(id) {
			return id, nil
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return "", err
	}
	id, err := newUUID()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(home, 0o700); err != nil {
		return "", err
	}
	// Written whole to a temp file, then linked into place: a reader never
	// sees a half-written file, and of two hooks creating it at once, one link
	// wins and both use its ID.
	tmp, err := os.CreateTemp(home, InstallationFile+".*")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	_, werr := tmp.WriteString(id + "\n")
	if cerr := tmp.Close(); werr == nil {
		werr = cerr
	}
	if werr != nil {
		return "", werr
	}
	if err := os.Link(tmp.Name(), path); err != nil && !errors.Is(err, fs.ErrExist) {
		return "", err
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	if got := strings.TrimSpace(string(b)); uuidRE.MatchString(got) {
		return got, nil
	}
	return "", fmt.Errorf("%s doesn't hold an installation ID", path)
}

// ResetInstallationID forgets this machine's installation ID: the next one
// is new. A server keeps an installation in the organization that first sent
// it, so signing in to another organization needs a new one.
func ResetInstallationID(home string) error {
	err := os.Remove(filepath.Join(home, InstallationFile))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}

func newUUID() (string, error) { // RFC 9562 version 4
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}
