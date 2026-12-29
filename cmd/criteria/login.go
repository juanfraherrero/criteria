package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// `criteria login`: the device flow (docs/organizations.md). The server gives
// a short code, a person approves it in the browser (signing in with GitHub,
// a token or the master password), and this machine gets its own API token.
// The token, the organization and the user are saved in config.json.

type deviceStart struct {
	DeviceCode              string `json:"deviceCode"`
	UserCode                string `json:"userCode"`
	VerificationURI         string `json:"verificationUri"`
	VerificationURIComplete string `json:"verificationUriComplete"`
	ExpiresIn               int    `json:"expiresIn"`
	Interval                int    `json:"interval"`
}

type devicePoll struct {
	Status       string `json:"status"` // pending | approved | denied | expired
	Token        string `json:"token"`
	Organization struct {
		Slug string `json:"slug"`
		Name string `json:"name"`
	} `json:"organization"`
	User struct {
		Login string `json:"login"`
	} `json:"user"`
}

// loginClient is swapped by tests (no real browser, a fast clock).
var loginClient = struct {
	http        *http.Client
	openBrowser func(url string) error
	sleep       func(time.Duration)
}{
	http:        &http.Client{Timeout: 15 * time.Second},
	openBrowser: openBrowser,
	sleep:       time.Sleep,
}

func runLogin(args []string, out io.Writer) error {
	fl := flag.NewFlagSet("login", flag.ContinueOnError)
	server := fl.String("server", "", "the Criteria server, e.g. https://criteria.acme.dev (default: the saved one)")
	noBrowser := fl.Bool("no-browser", false, "print the link instead of opening a browser")
	if err := fl.Parse(args); err != nil {
		return err
	}
	h, err := home()
	if err != nil {
		return err
	}
	saved, err := config.Load(h)
	if err != nil {
		return err
	}
	target := strings.TrimRight(*server, "/")
	if target == "" {
		target = saved.Server
	}
	if target == "" {
		return errors.New("which server? criteria login --server https://criteria.example.com")
	}
	return login(out, h, saved, target, !*noBrowser)
}

func login(out io.Writer, h string, saved config.Config, server string, browser bool) error {
	if err := (config.Config{Server: server, Token: strings.Repeat("x", 32)}).Validate(); err != nil {
		return err
	}
	host, _ := os.Hostname()
	if host == "" {
		host = "device"
	}
	var start deviceStart
	if err := postPublic(server+"/v1/auth/device", map[string]string{"clientName": host}, &start); err != nil {
		return fmt.Errorf("can't start the login at %s: %w", server, err)
	}
	fmt.Fprintf(out, "To sign in, open\n\n  %s\n\nand check that it shows the code  %s\n\n", start.VerificationURIComplete, start.UserCode)
	if browser {
		if err := loginClient.openBrowser(start.VerificationURIComplete); err == nil {
			fmt.Fprintln(out, "(opened in your browser)")
		}
	}
	fmt.Fprintln(out, "Waiting for approval…")

	interval := time.Duration(max(start.Interval, 1)) * time.Second
	deadline := time.Now().Add(time.Duration(max(start.ExpiresIn, 60)) * time.Second)
	for time.Now().Before(deadline) {
		loginClient.sleep(interval)
		var p devicePoll
		if err := postPublic(server+"/v1/auth/device/token", map[string]string{"deviceCode": start.DeviceCode}, &p); err != nil {
			var status httpStatusError
			if errors.As(err, &status) && status == http.StatusTooManyRequests {
				interval += time.Second
				continue
			}
			return err
		}
		switch p.Status {
		case "pending":
			continue
		case "denied":
			return errors.New("the login was denied in the browser")
		case "expired":
			return errors.New("the code expired: run criteria login again")
		case "approved":
			return saveLogin(out, h, saved, server, p)
		default:
			return fmt.Errorf("unexpected answer from the server: %q", p.Status)
		}
	}
	return errors.New("the code expired: run criteria login again")
}

func saveLogin(out io.Writer, h string, saved config.Config, server string, p devicePoll) error {
	// The server keeps an installation in the organization that first sent
	// it: another server or organization needs a new installation ID.
	if saved.Server != server || (saved.Organization != "" && saved.Organization != p.Organization.Slug) {
		if err := config.ResetInstallationID(h); err != nil {
			return err
		}
	}
	cfg := config.Config{Server: server, Token: p.Token, Organization: p.Organization.Slug, User: p.User.Login}
	if err := cfg.Validate(); err != nil {
		return err
	}
	if err := config.Save(h, cfg); err != nil {
		return err
	}
	fmt.Fprintf(out, "Signed in as %s in %s (%s). Sessions go to %s.\n", p.User.Login, p.Organization.Name, p.Organization.Slug, server)
	return nil
}

func runLogout(args []string, out io.Writer) error {
	if len(args) > 0 {
		return fmt.Errorf("logout takes no arguments")
	}
	h, err := home()
	if err != nil {
		return err
	}
	cfg, err := config.Load(h)
	if err != nil {
		return err
	}
	if cfg.Token == "" {
		fmt.Fprintln(out, "not signed in")
		return nil
	}
	// Keep the server, so `criteria login` knows where to go. Records wait in
	// the spool until someone signs in again.
	if err := config.Save(h, config.Config{Server: cfg.Server}); err != nil {
		return err
	}
	fmt.Fprintln(out, "signed out: the token is removed from this machine (revoke it in the server's settings if it leaked)")
	return nil
}

type httpStatusError int

func (e httpStatusError) Error() string { return fmt.Sprintf("the server answered %d", int(e)) }

func postPublic(url string, body any, into any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	resp, err := loginClient.http.Post(url, "application/json", bytes.NewReader(b))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return httpStatusError(resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(into)
}

func openBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	return cmd.Start()
}
