package main

import (
	"io"
	"strings"
	"testing"

	"github.com/Joaco-gavernet/thought/internal/config"
)

func TestReinstallKeepsTheSavedToken(t *testing.T) {
	home := t.TempDir()
	t.Setenv("THOUGHT_HOME", home)
	t.Setenv("THOUGHT_TOKEN", "")
	t.Setenv("THOUGHT_SERVER", "")
	token := strings.Repeat("t", 32)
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
	// A first install without any token is still refused.
	t.Setenv("THOUGHT_HOME", t.TempDir())
	if err := saveServer(io.Discard, "http://127.0.0.1:1", ""); err == nil {
		t.Fatal("first install without a token: want an error")
	}
}
