package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// fakeDeviceServer answers the device flow: pending twice, then `final`.
func fakeDeviceServer(t *testing.T, final string, org string) *httptest.Server {
	t.Helper()
	var polls atomic.Int32
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/auth/device":
			var body struct{ ClientName string }
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body.ClientName == "" {
				http.Error(w, "{}", http.StatusBadRequest)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"deviceCode": "dev-secret-0123456789abcdef", "userCode": "BCDF-GHJK",
				"verificationUri": "http://x/ui/device", "verificationUriComplete": "http://x/ui/device?code=BCDF-GHJK",
				"expiresIn": 600, "interval": 1,
			})
		case "/v1/auth/device/token":
			if polls.Add(1) < 3 {
				_, _ = w.Write([]byte(`{"status":"pending"}`))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status": final, "token": "crt_" + strings.Repeat("a", 40),
				"organization": map[string]string{"slug": org, "name": "Acme"},
				"user":         map[string]string{"login": "juan"},
			})
		default:
			http.NotFound(w, r)
		}
	}))
}

func fastLogin(t *testing.T) *[]string {
	t.Helper()
	opened := &[]string{}
	prev := loginClient
	loginClient.sleep = func(time.Duration) {}
	loginClient.openBrowser = func(u string) error { *opened = append(*opened, u); return nil }
	t.Cleanup(func() { loginClient = prev })
	return opened
}

func TestLoginSavesTheTokenOrganizationAndUser(t *testing.T) {
	h := t.TempDir()
	t.Setenv("CRITERIA_HOME", h)
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_SERVER", "")
	opened := fastLogin(t)
	srv := fakeDeviceServer(t, "approved", "acme")
	defer srv.Close()

	var out strings.Builder
	if err := runLogin([]string{"--server", srv.URL + "/"}, &out); err != nil {
		t.Fatal(err)
	}
	c, err := config.Load(h)
	if err != nil {
		t.Fatal(err)
	}
	if c.Server != srv.URL || c.Token != "crt_"+strings.Repeat("a", 40) || c.Organization != "acme" || c.User != "juan" {
		t.Fatalf("saved %+v", c)
	}
	if len(*opened) != 1 || !strings.Contains((*opened)[0], "code=BCDF-GHJK") {
		t.Fatalf("browser opened %v", *opened)
	}
	if !strings.Contains(out.String(), "BCDF-GHJK") || !strings.Contains(out.String(), "Signed in as juan") {
		t.Fatalf("output:\n%s", out.String())
	}
}

func TestLoginToAnotherOrganizationStartsANewInstallation(t *testing.T) {
	h := t.TempDir()
	t.Setenv("CRITERIA_HOME", h)
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_SERVER", "")
	fastLogin(t)
	srv := fakeDeviceServer(t, "approved", "acme")
	defer srv.Close()
	if err := runLogin([]string{"--server", srv.URL, "--no-browser"}, &strings.Builder{}); err != nil {
		t.Fatal(err)
	}
	first, _ := config.InstallationID(h)
	// Same server and organization again: the installation stays.
	srv2 := fakeDeviceServer(t, "approved", "acme")
	defer srv2.Close()
	_ = config.Save(h, config.Config{Server: srv2.URL, Token: strings.Repeat("t", 32), Organization: "acme"})
	if err := runLogin([]string{"--server", srv2.URL, "--no-browser"}, &strings.Builder{}); err != nil {
		t.Fatal(err)
	}
	if again, _ := config.InstallationID(h); again != first {
		t.Fatalf("same organization changed the installation: %s → %s", first, again)
	}
	// Another organization: a new installation ID.
	srv3 := fakeDeviceServer(t, "approved", "other")
	defer srv3.Close()
	_ = config.Save(h, config.Config{Server: srv3.URL, Token: strings.Repeat("t", 32), Organization: "acme"})
	if err := runLogin([]string{"--server", srv3.URL, "--no-browser"}, &strings.Builder{}); err != nil {
		t.Fatal(err)
	}
	if next, _ := config.InstallationID(h); next == first {
		t.Fatal("another organization kept the installation ID")
	}
}

func TestLoginDeniedSavesNothing(t *testing.T) {
	h := t.TempDir()
	t.Setenv("CRITERIA_HOME", h)
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_SERVER", "")
	fastLogin(t)
	srv := fakeDeviceServer(t, "denied", "acme")
	defer srv.Close()
	err := runLogin([]string{"--server", srv.URL, "--no-browser"}, &strings.Builder{})
	if err == nil || !strings.Contains(err.Error(), "denied") {
		t.Fatalf("err %v, want denied", err)
	}
	if _, err := os.Stat(filepath.Join(h, config.File)); !os.IsNotExist(err) {
		t.Fatal("a denied login wrote config.json")
	}
	if err := runLogin(nil, &strings.Builder{}); err == nil {
		t.Fatal("login without any server: want an error")
	}
}

func TestLogoutKeepsTheServerAndDropsTheToken(t *testing.T) {
	h := t.TempDir()
	t.Setenv("CRITERIA_HOME", h)
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_SERVER", "")
	_ = config.Save(h, config.Config{Server: "https://c.example", Token: strings.Repeat("t", 32), Organization: "acme", User: "juan"})
	if err := runLogout(nil, &strings.Builder{}); err != nil {
		t.Fatal(err)
	}
	c, _ := config.Load(h)
	if c.Server != "https://c.example" || c.Token != "" || c.User != "" {
		t.Fatalf("after logout %+v", c)
	}
}

func TestInstallWithATokenAsksTheServerWhoItIs(t *testing.T) {
	h := t.TempDir()
	t.Setenv("CRITERIA_HOME", h)
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_SERVER", "")
	token := "crt_" + strings.Repeat("b", 40)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/me" || r.Header.Get("Authorization") != "Bearer "+token {
			http.Error(w, "{}", http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"organization":{"slug":"acme"},"user":{"login":"juan"},"role":"member"}`))
	}))
	defer srv.Close()
	var out strings.Builder
	if err := saveServer(&out, srv.URL, token); err != nil {
		t.Fatal(err)
	}
	c, _ := config.Load(h)
	if c.Organization != "acme" || c.User != "juan" {
		t.Fatalf("saved %+v", c)
	}
	if !strings.Contains(out.String(), "token accepted: juan in organization acme") {
		t.Fatalf("output:\n%s", out.String())
	}
}
