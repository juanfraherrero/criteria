#!/bin/sh
# Installs the latest thought release on macOS or Linux and registers its hooks:
#   curl -fsSL https://raw.githubusercontent.com/Joaco-gavernet/thought/main/install.sh | sh
# THOUGHT_VERSION=v0.1.0 pins a release; THOUGHT_INSTALL_DIR picks the directory;
# THOUGHT_NO_HOOKS=1 installs the binary without touching agent settings;
# THOUGHT_BASE_URL downloads the release from elsewhere (a mirror, or the
# local server e2e/installer/test.sh starts).
set -eu

repo=Joaco-gavernet/thought

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) echo "thought: unsupported OS $(uname -s); on Windows use install.ps1" >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=amd64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) echo "thought: unsupported CPU $(uname -m); build from source: go install github.com/$repo/cmd/thought@latest" >&2; exit 1 ;;
esac

if [ -n "${THOUGHT_BASE_URL:-}" ]; then
  base=$THOUGHT_BASE_URL
elif [ -n "${THOUGHT_VERSION:-}" ]; then
  base="https://github.com/$repo/releases/download/$THOUGHT_VERSION"
else
  base="https://github.com/$repo/releases/latest/download"
fi
archive="thought_${os}_${arch}.tar.gz"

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
  echo "thought: checksum mismatch for $archive, not installing" >&2
  exit 1
fi
tar -xzf "$tmp/$archive" -C "$tmp" thought

dir=${THOUGHT_INSTALL_DIR:-}
if [ -z "$dir" ]; then
  if [ -w /usr/local/bin ]; then dir=/usr/local/bin; else dir="$HOME/.local/bin"; fi
fi
mkdir -p "$dir"
mv "$tmp/thought" "$dir/thought"
echo "installed $("$dir/thought" version) to $dir/thought"

# The hooks point at this binary's absolute path, so they work even when
# $dir isn't on PATH.
if [ -z "${THOUGHT_NO_HOOKS:-}" ]; then
  "$dir/thought" install
fi

case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "add $dir to your PATH to run thought yourself, e.g.: echo 'export PATH=\"$dir:\$PATH\"' >> ~/.profile" ;;
esac
