#!/bin/sh
# Installs the latest criteria release on macOS or Linux and registers its hooks:
#   curl -fsSL https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.sh | sh
# CRITERIA_VERSION=v0.1.0 pins a release; CRITERIA_INSTALL_DIR picks the directory;
# CRITERIA_NO_HOOKS=1 installs the binary without touching agent settings.
# CRITERIA_BASE_URL downloads the archives and checksums.txt from another place
# (a mirror, or a release fetched with `gh release download` while the repo is private).
set -eu

repo=juanfraherrero/criteria

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) echo "criteria: unsupported OS $(uname -s); on Windows use install.ps1" >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=amd64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) echo "criteria: unsupported CPU $(uname -m); build from source: go install github.com/$repo/cmd/criteria@latest" >&2; exit 1 ;;
esac

if [ -n "${CRITERIA_BASE_URL:-}" ]; then
  base=${CRITERIA_BASE_URL%/}
elif [ -n "${CRITERIA_VERSION:-}" ]; then
  base="https://github.com/$repo/releases/download/$CRITERIA_VERSION"
else
  base="https://github.com/$repo/releases/latest/download"
fi
archive="criteria_${os}_${arch}.tar.gz"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/$archive" "$base/$archive"
curl -fsSL -o "$tmp/checksums.txt" "$base/checksums.txt"

want=$(grep " $archive\$" "$tmp/checksums.txt" | cut -d' ' -f1)
if command -v sha256sum >/dev/null 2>&1; then
  got=$(sha256sum "$tmp/$archive" | cut -d' ' -f1)
else
  got=$(shasum -a 256 "$tmp/$archive" | cut -d' ' -f1)
fi
if [ -z "$want" ] || [ "$want" != "$got" ]; then
  echo "criteria: checksum mismatch for $archive, not installing" >&2
  exit 1
fi
tar -xzf "$tmp/$archive" -C "$tmp" criteria

dir=${CRITERIA_INSTALL_DIR:-}
if [ -z "$dir" ]; then
  if [ -w /usr/local/bin ]; then dir=/usr/local/bin; else dir="$HOME/.local/bin"; fi
fi
mkdir -p "$dir"
mv "$tmp/criteria" "$dir/criteria"
echo "installed $("$dir/criteria" version) to $dir/criteria"

# The hooks point at this binary's absolute path, so they work even when
# $dir isn't on PATH.
if [ -z "${CRITERIA_NO_HOOKS:-}" ]; then
  "$dir/criteria" install
fi

case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "add $dir to your PATH to run criteria yourself, e.g.: echo 'export PATH=\"$dir:\$PATH\"' >> ~/.profile" ;;
esac
