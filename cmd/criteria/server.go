package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/juanfraherrero/criteria/internal/config"
)

// saveServer validates and saves where records go, then checks the server
// answers and takes the token. A server that's down is a warning, not an
// error: records wait in the spool until it's back. Without any token it
// signs in (criteria login).
func saveServer(out io.Writer, server, token string) error {
	h, err := home()
	if err != nil {
		return err
	}
	server = strings.TrimRight(server, "/")
	saved, _ := config.Load(h)
	if token == "" {
		token = os.Getenv("CRITERIA_TOKEN")
	}
	if token == "" && saved.Server == server {
		// Reinstalling (a new binary, the same server): keep the saved token
		// rather than make people find it again.
		token = saved.Token
	}
	if token == "" {
		return login(out, h, saved, server, true)
	}
	cfg := config.Config{Server: server, Token: token}
	if token == saved.Token && server == saved.Server {
		cfg.Organization, cfg.User = saved.Organization, saved.User
	}
	if err := cfg.Validate(); err != nil {
		return err
	}
	me, status := whoAmI(cfg)
	if status == http.StatusOK && me.Organization.Slug != "" {
		if saved.Server != server || (saved.Organization != "" && saved.Organization != me.Organization.Slug) {
			if err := config.ResetInstallationID(h); err != nil {
				return err
			}
		}
		cfg.Organization = me.Organization.Slug
		if me.User != nil {
			cfg.User = me.User.Login
		}
	}
	if err := config.Save(h, cfg); err != nil {
		return err
	}
	fmt.Fprintf(out, "records go to %s (saved in %s)\n", server, h)
	switch status {
	case http.StatusOK:
		fmt.Fprintf(out, "server reached, token accepted: %s\n", me.describe())
	case http.StatusNotFound: // a server from before organizations
		if old := checkServer(cfg); old == http.StatusBadRequest {
			fmt.Fprintln(out, "server reached, token accepted")
		} else {
			fmt.Fprintf(out, "warning: the server answered %d: records will wait in the spool\n", old)
		}
	case http.StatusUnauthorized:
		fmt.Fprintln(out, "warning: the server refused the token: records will wait in the spool (criteria login)")
	case 0:
		fmt.Fprintln(out, "warning: can't reach the server now: records will wait in the spool")
	default:
		fmt.Fprintf(out, "warning: the server answered %d: records will wait in the spool\n", status)
	}
	return nil
}

type identity struct {
	Organization struct {
		Slug string `json:"slug"`
	} `json:"organization"`
	User *struct {
		Login string `json:"login"`
	} `json:"user"`
	Role        string `json:"role"`
	LegacyToken bool   `json:"legacyToken"`
}

func (i identity) describe() string {
	if i.User == nil {
		return fmt.Sprintf("organization %s (shared legacy token)", i.Organization.Slug)
	}
	return fmt.Sprintf("%s in organization %s (%s)", i.User.Login, i.Organization.Slug, i.Role)
}

// whoAmI asks GET /v1/me who the token is. 0: unreachable.
func whoAmI(cfg config.Config) (identity, int) {
	var me identity
	req, err := http.NewRequest(http.MethodGet, cfg.Server+"/v1/me", nil)
	if err != nil {
		return me, 0
	}
	req.Header.Set("Authorization", "Bearer "+cfg.Token)
	resp, err := (&http.Client{Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		return me, 0
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&me)
	}
	return me, resp.StatusCode
}

// checkServer posts an empty batch: 401 means a bad token, 400 a good one
// (an empty batch is invalid, so nothing is stored). For servers without /v1/me.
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
