//go:build !windows

package main

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
	"github.com/juanfraherrero/criteria/internal/event"
)

func TestCodexThreadCost(t *testing.T) {
	// Keep the Unix socket path short even under a long temporary directory.
	t.Chdir(t.TempDir())
	t.Setenv("CODEX_HOME", ".")
	t.Setenv("CRITERIA_SERVER", "")
	t.Setenv("CRITERIA_TOKEN", "")
	if err := os.Mkdir("app-server-control", 0700); err != nil {
		t.Fatal(err)
	}
	orig := spawnFlush
	t.Cleanup(func() { spawnFlush = orig })
	for _, tc := range []struct {
		name, thread string
		native       any
		record       bool
	}{
		{"reported", "s", 123456, true},
		{"zero", "s", 0, true},
		{"estimate only", "s", nil, false},
		{"other thread", "other", 42, false},
		{"invalid", "s", -1, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			home := t.TempDir()
			t.Setenv("CRITERIA_HOME", home)
			listener, err := net.Listen("unix", "app-server-control/app-server-control.sock")
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			usage := map[string]any{
				"threadId": tc.thread, "nativeUsageUsdMicros": tc.native,
				"estimatedUsageUsdMicros": 999999, "estimatedUsageCreditsMicros": 888888,
			}
			go http.Serve(listener, fakeUsageServer(t, usage))
			var thread string
			spawnFlush = func(id string) error { thread = id; return nil }
			runHook([]string{"codex"}, strings.NewReader(`{"session_id":"s","hook_event_name":"SessionEnd"}`))
			if thread != "s" || len(spool(t, home)) != 1 {
				t.Fatalf("expected the hook alone and a pending lookup for s, got %q", thread)
			}
			if err := runFlush([]string{"--quiet", "--codex-thread", thread}, io.Discard); err != nil {
				t.Fatal(err)
			}
			records := spool(t, home)
			if !tc.record {
				if len(records) != 1 {
					t.Fatalf("unexpected usage: %v", records)
				}
				return
			}
			if len(records) != 2 || records[1].Kind != event.KindUsage || records[1].SessionID != "s" {
				t.Fatalf("missing thread cost: %v", records)
			}
			var data map[string]any
			if json.Unmarshal(records[1].Payload, &data) != nil || len(data) != 2 ||
				data["threadId"] != "s" || data["nativeUsageUsdMicros"] != float64(tc.native.(int)) {
				t.Fatalf("expected only thread ID and reported micros, got %s", records[1].Payload)
			}
		})
	}
}

func fakeUsageServer(t *testing.T, usage map[string]any) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		for _, method := range []string{"initialize", "initialized", "account/usage/read"} {
			var req struct {
				ID     int
				Method string
				Params struct{ ThreadID string }
			}
			if err := conn.ReadJSON(&req); err != nil || req.Method != method {
				t.Errorf("expected %s, got %s (%v)", method, req.Method, err)
				return
			}
			if method == "initialized" {
				continue
			}
			result := map[string]any{}
			if method == "account/usage/read" {
				if req.Params.ThreadID != "s" {
					t.Errorf("wrong thread: %q", req.Params.ThreadID)
				}
				result["threadUsage"] = usage
				result["summary"] = map[string]int{"lifetimeTokens": 777777}
			}
			if err := conn.WriteJSON(map[string]any{"id": req.ID, "result": result}); err != nil {
				t.Error(err)
				return
			}
		}
	})
}
