.PHONY: build test install

build:
	go build -o bin/criteria ./cmd/criteria

test:
	test -z "$$(gofmt -l .)"
	go vet ./...
	go test ./...

AGENT ?= claude

# Install the binary and register hooks for the selected agent.
install:
	go install ./cmd/criteria
	"$$(go env GOPATH)/bin/criteria" install --agent "$(AGENT)"
