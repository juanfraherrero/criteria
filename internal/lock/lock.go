// Package lock is a cross-process lock on a file, portable to every OS Go
// builds for: hooks of one session run in parallel (async), so two of them
// may append to the spool or read the same transcript at once.
package lock

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"time"
)

// stale is how old a lock file can get before it's taken as left behind by a
// hook that was killed (Claude Code cancels hooks past their timeout).
const stale = 60 * time.Second

// ErrTimeout is what With returns when the lock stayed held past its wait.
var ErrTimeout = errors.New("timed out waiting for the lock")

// IsTimeout reports whether err means the lock was held by someone else.
func IsTimeout(err error) bool { return errors.Is(err, ErrTimeout) }

// With runs fn while holding path+".lock". It waits up to wait for the lock.
func With(path string, wait time.Duration, fn func() error) error {
	lockPath := path + ".lock"
	deadline := time.Now().Add(wait)
	for {
		f, err := os.OpenFile(lockPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err == nil {
			f.Close()
			defer os.Remove(lockPath)
			return fn()
		}
		if !errors.Is(err, fs.ErrExist) {
			return err
		}
		if st, err := os.Stat(lockPath); err == nil && time.Since(st.ModTime()) > stale {
			os.Remove(lockPath)
			continue
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("%w: %s", ErrTimeout, lockPath)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
