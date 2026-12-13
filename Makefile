.PHONY: build test install

build:
	go build -o bin/thought ./cmd/thought

test:
	test -z "$$(gofmt -l .)"
	go vet ./...
	go test ./...

# Installs the binary with Go and registers the hooks for Claude Code.
install:
	go install ./cmd/thought
	"$$(go env GOPATH)/bin/thought" install
