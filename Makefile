.PHONY: build test install

build:
	go build -o bin/thought ./cmd/thought

test:
	test -z "$$(gofmt -l .)"
	go vet ./...
	go test ./...

AGENT ?= claude

# Install the binary and register hooks for the selected agent.
install:
	go install ./cmd/thought
	"$$(go env GOPATH)/bin/thought" install --agent "$(AGENT)"
