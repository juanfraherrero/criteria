package main

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// saveServer validates and saves where records go, then checks the server
// answers and takes the token. A server that's down is a warning, not an
// error: records wait in the spool until it's back.
func saveServer(out io.Writer, server, token string) error {
	h, err := home()
	if err != nil {
		return err
	}
	if token == "" {
		token = os.Getenv("CRITERIA_TOKEN")
	}
	if token == "" {
		// Reinstalling (a new binary, the same server): keep the saved token
		// rather than make people find it again.
		if saved, err := config.Load(h); err == nil {
			token = saved.Token
		}
	}
	cfg := config.Config{Server: server, Token: token}
	if err := cfg.Validate(); err != nil {
		return err
	}
	if err := config.Save(h, cfg); err != nil {
		return err
	}
	fmt.Fprintf(out, "records go to %s (saved in %s)\n", server, h)
	switch status := checkServer(cfg); status {
	case http.StatusBadRequest: // the token passed; the empty body didn't
		fmt.Fprintln(out, "server reached, token accepted")
	case http.StatusUnauthorized:
		fmt.Fprintln(out, "warning: the server refused the token: records will wait in the spool")
	case 0:
		fmt.Fprintln(out, "warning: can't reach the server now: records will wait in the spool")
	default:
		fmt.Fprintf(out, "warning: the server answered %d: records will wait in the spool\n", status)
	}
	return nil
}

// checkServer posts an empty batch: 401 means a bad token, 400 a good one
// (an empty batch is invalid, so nothing is stored).
func checkServer(cfg config.Config) int {
	req, err := http.NewRequest(http.MethodPost, cfg.Server+"/v1/events", bytes.NewReader([]byte(`{}`)))
	if err != nil {
		return 0
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+cfg.Token)
	resp, err := (&http.Client{Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		return 0
	}
	resp.Body.Close()
	return resp.StatusCode
}
