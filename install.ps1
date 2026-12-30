# Installs the latest criteria release on Windows and registers its hooks:
#   irm https://raw.githubusercontent.com/juanfraherrero/criteria/main/install.ps1 | iex
# $env:CRITERIA_VERSION = "v0.1.0" pins a release; $env:CRITERIA_INSTALL_DIR picks the directory;
# $env:CRITERIA_NO_HOOKS = "1" installs the binary without touching agent settings.
# $env:CRITERIA_SERVER = "https://criteria.example.com" also signs this machine in to that server.
# $env:CRITERIA_UP = "1" also runs a server on this machine with Docker and records to it (criteria up).
$ErrorActionPreference = "Stop"

$repo = "juanfraherrero/criteria"

switch ($env:PROCESSOR_ARCHITECTURE) {
  "AMD64" { $arch = "amd64" }
  "ARM64" { $arch = "arm64" }
  default { throw "criteria: unsupported CPU $($env:PROCESSOR_ARCHITECTURE); build from source: go install github.com/$repo/cmd/criteria@latest" }
}

if ($env:CRITERIA_VERSION) {
  $base = "https://github.com/$repo/releases/download/$($env:CRITERIA_VERSION)"
} else {
  $base = "https://github.com/$repo/releases/latest/download"
}
$archive = "criteria_windows_$arch.zip"

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("criteria-" + [System.Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Invoke-WebRequest -UseBasicParsing -Uri "$base/$archive" -OutFile (Join-Path $tmp $archive)
  Invoke-WebRequest -UseBasicParsing -Uri "$base/checksums.txt" -OutFile (Join-Path $tmp "checksums.txt")

  $line = Get-Content (Join-Path $tmp "checksums.txt") | Where-Object { $_ -match " $([regex]::Escape($archive))$" }
  if (-not $line) { throw "criteria: $archive is not in checksums.txt, not installing" }
  $want = ($line -split " ")[0].ToLower()
  $got = (Get-FileHash -Algorithm SHA256 (Join-Path $tmp $archive)).Hash.ToLower()
  if ($want -ne $got) { throw "criteria: checksum mismatch for $archive, not installing" }

  Expand-Archive -Path (Join-Path $tmp $archive) -DestinationPath $tmp -Force

  $dir = $env:CRITERIA_INSTALL_DIR
  if (-not $dir) { $dir = Join-Path $env:LOCALAPPDATA "Programs\criteria" }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $exe = Join-Path $dir "criteria.exe"
  Move-Item -Force (Join-Path $tmp "criteria.exe") $exe
  Write-Host "installed $(& $exe version) to $exe"

  # The hooks point at this binary's absolute path, so they work even before PATH is updated.
  if ($env:CRITERIA_UP) {
    & $exe up
  } elseif (-not $env:CRITERIA_NO_HOOKS) {
    if ($env:CRITERIA_SERVER) { & $exe install --server $env:CRITERIA_SERVER } else { & $exe install }
  }

  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (($userPath -split ";") -notcontains $dir) {
    [Environment]::SetEnvironmentVariable("Path", "$userPath;$dir", "User")
    Write-Host "added $dir to your user PATH (open a new terminal to use it)"
  }
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
