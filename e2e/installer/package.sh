#!/bin/sh
# Builds a release-shaped directory for this machine's OS and CPU, named like
# goreleaser's (thought_<os>_<arch>.tar.gz + checksums.txt), so test.sh can
# run without goreleaser. CI tests goreleaser's own snapshot instead.
#   sh e2e/installer/package.sh [OUT_DIR]   (default dist-e2e)
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
out=${1:-$root/dist-e2e}
os=$(cd "$root" && go env GOOS)
arch=$(cd "$root" && go env GOARCH)
[ "$os" = windows ] && { echo "package.sh: on Windows use goreleaser (see .github/workflows/ci.yml)" >&2; exit 1; }

rm -rf "$out"
mkdir -p "$out"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
(cd "$root" && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=0.0.0-e2e" -o "$stage/thought" ./cmd/thought)
cp "$root/README.md" "$stage/"
tar -czf "$out/thought_${os}_${arch}.tar.gz" -C "$stage" thought README.md
cd "$out"
if command -v sha256sum >/dev/null 2>&1; then sha256sum ./*.tar.gz; else shasum -a 256 ./*.tar.gz; fi |
  sed 's# \./# #' > checksums.txt
echo "$out"
