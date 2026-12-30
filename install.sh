#!/bin/sh
# Installs the latest criteria release on macOS or Linux and registers its hooks:
#   curl -fsSL https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.sh | sh
# CRITERIA_VERSION=v0.1.0 pins a release; CRITERIA_INSTALL_DIR picks the directory;
# CRITERIA_NO_HOOKS=1 installs the binary without touching agent settings.
# CRITERIA_SERVER=https://criteria.example.com also signs this machine in to
# that server (a browser opens to approve it; CRITERIA_TOKEN skips that).
# `| sh -s -- up [flags]` also runs a server on this machine with Docker and
# records to it (criteria up): the quickest way to try Criteria.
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

if [ -n "${CRITERIA_VERSION:-}" ]; then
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
if [ "${1:-}" = up ]; then
  shift
  "$dir/criteria" up "$@"
elif [ -z "${CRITERIA_NO_HOOKS:-}" ]; then
  if [ -n "${CRITERIA_SERVER:-}" ]; then
    "$dir/criteria" install --server "$CRITERIA_SERVER"
  else
    "$dir/criteria" install
  fi
fi

case ":$PATH:" in
  *":$dir:"*) ;;
  *)
    case "${SHELL:-}" in
      */zsh) rc="~/.zshrc" ;;
      */bash) rc="~/.bashrc" ;;
      *) rc="~/.profile" ;;
    esac
    echo "add $dir to your PATH to run criteria yourself, e.g.: echo 'export PATH=\"$dir:\$PATH\"' >> $rc" ;;
esac
