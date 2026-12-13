package store

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/juanfraherrero/criteria/internal/event"
)

func seqs(t *testing.T, dir string) []int64 {
	t.Helper()
	f, err := os.Open(filepath.Join(dir, SpoolFile))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var out []int64
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var r event.Record
		if err := json.Unmarshal(sc.Bytes(), &r); err != nil {
			t.Fatal(err)
		}
		out = append(out, r.Seq)
	}
	return out
}

func TestSpoolNumbersRecordsInOrder(t *testing.T) {
	dir := t.TempDir()
	st := JSONL(dir)
	rec := event.Record{Kind: event.KindHook, Agent: "claude"}
	if err := st.Write(rec, rec); err != nil {
		t.Fatal(err)
	}
	if err := st.Write(rec); err != nil {
		t.Fatal(err)
	}
	if got := seqs(t, dir); len(got) != 3 || got[0] != 1 || got[1] != 2 || got[2] != 3 {
		t.Fatalf("seqs %v, want [1 2 3]", got)
	}
	// The sender empties the spool once sent; numbering goes on from there.
	if err := os.Truncate(filepath.Join(dir, SpoolFile), 0); err != nil {
		t.Fatal(err)
	}
	if err := st.Write(rec); err != nil {
		t.Fatal(err)
	}
	if got := seqs(t, dir); len(got) != 1 || got[0] != 4 {
		t.Fatalf("after emptying the spool: seqs %v, want [4]", got)
	}
}

func TestSpoolSeqIsUniqueUnderParallelWriters(t *testing.T) {
	dir := t.TempDir()
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := JSONL(dir).Write(event.Record{Kind: event.KindHook}, event.Record{Kind: event.KindTranscript}); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	seen := map[int64]bool{}
	for _, s := range seqs(t, dir) {
		if s < 1 || seen[s] {
			t.Fatalf("seq %d repeated or missing", s)
		}
		seen[s] = true
	}
	if len(seen) != 40 {
		t.Fatalf("%d records, want 40", len(seen))
	}
}
