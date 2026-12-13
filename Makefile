.PHONY: build test e2e e2e-update e2e-installer e2e-agents install

build:
	go build -o bin/thought ./cmd/thought

# Unit tests plus the e2e suite (./e2e). What CI runs on every OS.
test:
	test -z "$$(gofmt -l .)"
	go vet ./...
	go test ./...

e2e:
	go test -count=1 -v ./e2e/...

# Rewrite e2e golden files after an intended change to the installed hooks.
e2e-update:
	go test -count=1 ./e2e/... -update

# install.sh end to end, against a release built for this machine.
e2e-installer:
	sh e2e/installer/package.sh dist-e2e
	sh e2e/installer/test.sh dist-e2e

# A real session of each agent (needs their login or API keys; costs money).
e2e-agents:
	sh e2e/agents/run.sh claude
	sh e2e/agents/run.sh codex

# Installs the binary with Go and registers the hooks for the agents found.
install:
	go install ./cmd/thought
	"$$(go env GOPATH)/bin/thought" install
