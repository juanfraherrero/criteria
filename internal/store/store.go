// Package store is where hook records go. The destination is a database
// (postgres.go, still commented out); until then records are appended to a
// local JSONL spool (jsonl.go), which goes away when the database is wired.
package store

import "github.com/Joaco-gavernet/thought/internal/event"

// Store writes records.
type Store interface {
	Write(recs ...event.Record) error
}
