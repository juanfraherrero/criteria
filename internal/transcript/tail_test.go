package transcript

import (
	"os"
	"path/filepath"
	"testing"
)

func appendTo(t *testing.T, p, s string) {
	t.Helper()
	f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	f.WriteString(s)
	f.Close()
}

func strs(b [][]byte) []string {
	var out []string
	for _, l := range b {
		out = append(out, string(l))
	}
	return out
}

func TestReadOnlyNewCompleteLines(t *testing.T) {
	dir := t.TempDir()
	state := filepath.Join(dir, "state")
	p := filepath.Join(dir, "s.jsonl")

	if l, err := Read(state, p); err != nil || len(l) != 0 {
		t.Fatalf("missing file: %v %v", l, err)
	}
	appendTo(t, p, "{\"a\":1}\n{\"b\":2}\n{\"c\":")
	l, err := Read(state, p)
	if err != nil {
		t.Fatal(err)
	}
	if got := strs(l); len(got) != 2 || got[0] != `{"a":1}` || got[1] != `{"b":2}` {
		t.Fatalf("first read %v", got)
	}
	if l, _ := Read(state, p); len(l) != 0 {
		t.Fatalf("nothing new yet, got %v", strs(l))
	}
	appendTo(t, p, "3}\n")
	if got := strs(must(Read(state, p))); len(got) != 1 || got[0] != `{"c":3}` {
		t.Fatalf("finished line %v", got)
	}
	// Rewritten shorter: start over.
	os.WriteFile(p, []byte("{\"z\":0}\n"), 0o600)
	if got := strs(must(Read(state, p))); len(got) != 1 || got[0] != `{"z":0}` {
		t.Fatalf("after rewrite %v", got)
	}
}

func TestReadSessionIncludesSubagents(t *testing.T) {
	dir := t.TempDir()
	state := filepath.Join(dir, "state")
	main := filepath.Join(dir, "abc.jsonl")
	appendTo(t, main, "{\"m\":1}\n")
	sub := filepath.Join(dir, "abc", "subagents")
	os.MkdirAll(sub, 0o700)
	appendTo(t, filepath.Join(sub, "agent-x1.jsonl"), "{\"s\":1}\n")

	files, err := ReadSession(state, main)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 2 || files[0].AgentID != "" || files[1].AgentID != "x1" {
		t.Fatalf("files %+v", files)
	}
	if files, _ := ReadSession(state, main); len(files) != 0 {
		t.Fatalf("second read should be empty, got %+v", files)
	}
}

func must(l [][]byte, err error) [][]byte {
	if err != nil {
		panic(err)
	}
	return l
}
