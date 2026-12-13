// Package store is where hook records go: the local JSONL spool (jsonl.go),
// thought's outbox. internal/sender sends it to the server.
package store

import "github.com/Joaco-gavernet/thought/internal/event"

// Store writes records.
type Store interface {
	Write(recs ...event.Record) error
}
