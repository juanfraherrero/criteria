package main

import (
	"io"
	"path/filepath"
	"strings"
	"testing"

	"github.com/juanfraherrero/criteria/internal/config"
)

func TestCriteriaHome(t *testing.T) {
	user := t.TempDir()
	t.Setenv("HOME", user)
	t.Setenv("USERPROFILE", user)
	t.Setenv("CRITERIA_HOME", "")
	if got, err := home(); err != nil || got != filepath.Join(user, ".criteria") {
		t.Fatalf("default home: %q, %v", got, err)
	}
	custom := t.TempDir()
	t.Setenv("CRITERIA_HOME", custom)
	if got, err := home(); err != nil || got != custom {
		t.Fatalf("custom home: %q, %v", got, err)
	}
}

func TestReinstallKeepsTheSavedToken(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_SERVER", "")
	token := "crt_" + strings.Repeat("t", 40)
	// 127.0.0.1:1 refuses connections: install warns and still saves.
	if err := saveServer(io.Discard, "http://127.0.0.1:1", token); err != nil {
		t.Fatal(err)
	}
	if err := saveServer(io.Discard, "http://127.0.0.1:1", ""); err != nil {
		t.Fatalf("reinstall without --token: %v", err)
	}
	c, err := config.Load(home)
	if err != nil || c.Token != token {
		t.Fatalf("token after reinstall %q, %v; want the saved one", c.Token, err)
	}
	// A first install without any token signs in; with the server down, that fails.
	fastLogin(t) // never a real browser in tests
	t.Setenv("CRITERIA_HOME", t.TempDir())
	if err := saveServer(io.Discard, "http://127.0.0.1:1", ""); err == nil {
		t.Fatal("first install without a token: want an error")
	}
}

func TestReinstallDropsASharedTokenFromBeforeOrganizations(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CRITERIA_HOME", home)
	t.Setenv("CRITERIA_TOKEN", "")
	t.Setenv("CRITERIA_SERVER", "")
	fastLogin(t)
	shared := strings.Repeat("s", 64)
	if err := config.Save(home, config.Config{Server: "http://127.0.0.1:1", Token: shared}); err != nil {
		t.Fatal(err)
	}
	// Not kept: the reinstall signs in, which fails with the server down.
	if err := saveServer(io.Discard, "http://127.0.0.1:1", ""); err == nil {
		t.Fatal("reinstall over a shared token: want a sign-in (an error here)")
	}
	if err := saveServer(io.Discard, "http://127.0.0.1:1", shared); err == nil {
		t.Fatal("install --token with a shared token: want it refused")
	}
}
