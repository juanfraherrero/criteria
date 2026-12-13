package codex

import (
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"time"

	"github.com/gorilla/websocket"
	"github.com/juanfraherrero/criteria/internal/event"
)

// The local app server is optional. One deadline covers the handshake and
// all requests on this connection.
type appServer struct {
	*websocket.Conn
	id int
}

func appServerSocket() string {
	settings, err := (Agent{}).SettingsPath("user", "")
	if err != nil {
		return ""
	}
	return filepath.Join(filepath.Dir(settings), "app-server-control", "app-server-control.sock")
}

// HasAppServer avoids starting a background process for standalone sessions.
func HasAppServer() bool {
	info, err := os.Stat(appServerSocket())
	return err == nil && info.Mode()&os.ModeSocket != 0
}

func connectAppServer(timeout time.Duration) *appServer {
	socket := appServerSocket()
	deadline := time.Now().Add(timeout)
	ctx, cancel := context.WithDeadline(context.Background(), deadline)
	defer cancel()
	dialer := websocket.Dialer{NetDialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}
	conn, _, err := dialer.DialContext(ctx, "ws://localhost/", nil)
	if err != nil {
		return nil
	}
	conn.SetReadDeadline(deadline)
	conn.SetWriteDeadline(deadline)
	server := &appServer{Conn: conn}
	var init json.RawMessage
	if !server.call("initialize", map[string]any{"clientInfo": map[string]string{"name": "criteria", "version": "1"}}, &init) ||
		conn.WriteJSON(map[string]any{"method": "initialized", "params": struct{}{}}) != nil {
		conn.Close()
		return nil
	}
	return server
}

func (s *appServer) call(method string, params any, out any) bool {
	s.id++
	if s.WriteJSON(map[string]any{"id": s.id, "method": method, "params": params}) != nil {
		return false
	}
	for {
		var reply struct {
			ID     int
			Result json.RawMessage
		}
		if s.ReadJSON(&reply) != nil {
			return false
		}
		if reply.ID == s.id {
			return json.Unmarshal(reply.Result, out) == nil
		}
	}
}

// ThreadCost reads a cumulative USD snapshot. Codex may contact its billing
// service, so only the detached worker calls this. Never store the account
// summary, credit estimates or estimated USD.
func ThreadCost(session string) *event.Record {
	if session == "" {
		return nil
	}
	server := connectAppServer(5 * time.Second)
	if server == nil {
		return nil
	}
	defer server.Close()
	var result struct {
		ThreadUsage struct {
			ThreadID  string `json:"threadId"`
			NativeUSD *int64 `json:"nativeUsageUsdMicros"`
		} `json:"threadUsage"`
	}
	if !server.call("account/usage/read", map[string]string{"threadId": session}, &result) {
		return nil
	}
	u := result.ThreadUsage
	const maxSafeInteger = 1<<53 - 1 // Ingest validates JSON numbers in JavaScript.
	if u.ThreadID != session || u.NativeUSD == nil || *u.NativeUSD < 0 || *u.NativeUSD > maxSafeInteger {
		return nil
	}
	payload, err := json.Marshal(u)
	if err != nil {
		return nil
	}
	return &event.Record{
		Kind: event.KindUsage, Agent: "codex", SessionID: session,
		ReceivedAt: time.Now().UTC().Format(time.RFC3339Nano), Payload: payload,
	}
}
