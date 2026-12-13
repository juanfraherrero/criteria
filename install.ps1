# Installs the latest thought release on Windows and registers its hooks:
#   irm https://raw.githubusercontent.com/Joaco-gavernet/thought/main/install.ps1 | iex
# $env:THOUGHT_VERSION = "v0.1.0" pins a release; $env:THOUGHT_INSTALL_DIR picks the directory;
# $env:THOUGHT_NO_HOOKS = "1" installs the binary without touching agent settings;
# $env:THOUGHT_NO_PATH = "1" leaves the user PATH alone;
# $env:THOUGHT_BASE_URL downloads the release from elsewhere (a mirror, or the
# local server e2e/installer/test.ps1 starts).
$ErrorActionPreference = "Stop"

$repo = "Joaco-gavernet/thought"

switch ($env:PROCESSOR_ARCHITECTURE) {
  "AMD64" { $arch = "amd64" }
  "ARM64" { $arch = "arm64" }
  default { throw "thought: unsupported CPU $($env:PROCESSOR_ARCHITECTURE); build from source: go install github.com/$repo/cmd/thought@latest" }
}

if ($env:THOUGHT_BASE_URL) {
  $base = $env:THOUGHT_BASE_URL
} elseif ($env:THOUGHT_VERSION) {
  $base = "https://github.com/$repo/releases/download/$($env:THOUGHT_VERSION)"
} else {
  $base = "https://github.com/$repo/releases/latest/download"
}
$archive = "thought_windows_$arch.zip"

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("thought-" + [System.Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Invoke-WebRequest -UseBasicParsing -Uri "$base/$archive" -OutFile (Join-Path $tmp $archive)
  Invoke-WebRequest -UseBasicParsing -Uri "$base/checksums.txt" -OutFile (Join-Path $tmp "checksums.txt")

  $line = Get-Content (Join-Path $tmp "checksums.txt") | Where-Object { $_ -match " $([regex]::Escape($archive))$" }
  if (-not $line) { throw "thought: $archive is not in checksums.txt, not installing" }
  $want = ($line -split " ")[0].ToLower()
  $got = (Get-FileHash -Algorithm SHA256 (Join-Path $tmp $archive)).Hash.ToLower()
  if ($want -ne $got) { throw "thought: checksum mismatch for $archive, not installing" }

  Expand-Archive -Path (Join-Path $tmp $archive) -DestinationPath $tmp -Force

  $dir = $env:THOUGHT_INSTALL_DIR
  if (-not $dir) { $dir = Join-Path $env:LOCALAPPDATA "Programs\thought" }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $exe = Join-Path $dir "thought.exe"
  Move-Item -Force (Join-Path $tmp "thought.exe") $exe
  Write-Host "installed $(& $exe version) to $exe"

  # The hooks point at this binary's absolute path, so they work even before PATH is updated.
  if (-not $env:THOUGHT_NO_HOOKS) { & $exe install }

  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not $env:THOUGHT_NO_PATH -and ($userPath -split ";") -notcontains $dir) {
    [Environment]::SetEnvironmentVariable("Path", "$userPath;$dir", "User")
    Write-Host "added $dir to your user PATH (open a new terminal to use it)"
  }
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
