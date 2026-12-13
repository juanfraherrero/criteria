# End-to-end test of install.ps1 on Windows, as a new developer would run it,
# against a release served from DIST_DIR by a local HTTP server. Everything is
# installed into a throwaway USERPROFILE; the user PATH is left alone.
#
#   pwsh e2e/installer/test.ps1 DIST_DIR
#
# DIST_DIR is goreleaser's dist/. Needs python (for the server).
param([Parameter(Mandatory = $true)][string]$Dist)
$ErrorActionPreference = "Stop"

$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$dist = Resolve-Path $Dist
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("thought-e2e-" + [System.Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null

function Fail($msg) { Write-Host "FAIL: $msg"; exit 1 }
function Ok($msg) { Write-Host "ok   $msg" }

# Thought hooks in a hooks file: event -> commands ending in " hook <agent>".
function ThoughtHooks($path, $agent) {
  $d = Get-Content -Raw $path | ConvertFrom-Json
  $n = 0
  foreach ($ev in $d.hooks.PSObject.Properties) {
    foreach ($g in $ev.Value) { foreach ($h in $g.hooks) { if ($h.command -like "* hook $agent") { $n++ } } }
  }
  return $n
}

$server = $null
$saved = @{ USERPROFILE = $env:USERPROFILE; HOME = $env:HOME }
try {
  $www = Join-Path $tmp "www"
  New-Item -ItemType Directory -Path (Join-Path $www "good") | Out-Null
  Copy-Item (Join-Path $dist "checksums.txt"), (Join-Path $dist "thought_windows_*.zip") (Join-Path $www "good")

  $port = Get-Random -Minimum 20000 -Maximum 60000
  $server = Start-Process python -ArgumentList "-m", "http.server", "$port", "--bind", "127.0.0.1", "--directory", "`"$www`"" -PassThru -WindowStyle Hidden
  $up = $false
  for ($i = 0; $i -lt 100 -and -not $up; $i++) {
    try { Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/good/checksums.txt" | Out-Null; $up = $true } catch { Start-Sleep -Milliseconds 100 }
  }
  if (-not $up) { Fail "local release server didn't start" }

  # A fresh profile with Claude Code and Codex, each with its own hooks.
  $home_ = Join-Path $tmp "home"
  New-Item -ItemType Directory -Path (Join-Path $home_ ".claude"), (Join-Path $home_ ".codex") | Out-Null
  Copy-Item (Join-Path $root "e2e\testdata\install\claude-settings.json") (Join-Path $home_ ".claude\settings.json")
  Copy-Item (Join-Path $root "e2e\testdata\install\codex-hooks.json") (Join-Path $home_ ".codex\hooks.json")
  $env:USERPROFILE = $home_
  $env:HOME = $home_
  $bin = Join-Path $tmp "bin"
  $env:THOUGHT_BASE_URL = "http://127.0.0.1:$port/good"
  $env:THOUGHT_INSTALL_DIR = $bin
  $env:THOUGHT_NO_PATH = "1"

  & (Join-Path $root "install.ps1")
  $exe = Join-Path $bin "thought.exe"
  if (-not (Test-Path $exe)) { Fail "no binary at $exe" }
  Ok "installed $(& $exe version)"

  $s = Join-Path $home_ ".claude\settings.json"
  $c = Join-Path $home_ ".codex\hooks.json"
  if ((ThoughtHooks $s "claude") -ne 15) { Fail "Claude settings should have 15 thought hooks" }
  if ((ThoughtHooks $c "codex") -ne 13) { Fail "Codex hooks.json should have 13 thought hooks" }
  if (-not ((Get-Content -Raw $s) -match "prettier")) { Fail "user's Claude hook lost" }
  if (-not ((Get-Content -Raw $c) -match "policy.py")) { Fail "user's Codex hook lost" }
  Ok "hooks: 15 for Claude Code, 13 for Codex, the user's own hooks kept"

  # The installed binary records what the hooks send.
  $tr = Join-Path $tmp "transcript.jsonl"
  Set-Content -Path $tr -Value '{"type":"user","message":{"role":"user","content":"hola"}}'
  foreach ($agent in "claude", "codex") {
    $payload = @{ session_id = "s-$agent"; hook_event_name = "Stop"; transcript_path = $tr; cwd = $tmp } | ConvertTo-Json -Compress
    $out = $payload | & $exe hook $agent
    if ($LASTEXITCODE -ne 0 -or $out) { Fail "$agent hook: exit $LASTEXITCODE, output '$out'" }
  }
  $status = & $exe status | Out-String
  if (-not ($status -match "\(3 records\)")) { Fail "status: $status" }
  Ok "hooks record (2 events, 1 transcript line)"

  & $exe uninstall | Out-Null
  foreach ($pair in @(@($s, "claude-settings.json"), @($c, "codex-hooks.json"))) {
    $got = Get-Content -Raw $pair[0] | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
    $want = Get-Content -Raw (Join-Path $root "e2e\testdata\install\$($pair[1])") | ConvertFrom-Json | ConvertTo-Json -Depth 20 -Compress
    if ($got -ne $want) { Fail "uninstall didn't restore $($pair[0]):`n$got`nvs`n$want" }
  }
  Ok "uninstall: back to the user's original config"
  Write-Host "PASS install.ps1 e2e"
} finally {
  if ($server) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
  $env:USERPROFILE = $saved.USERPROFILE
  $env:HOME = $saved.HOME
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
