# One-click launcher for the Desktop shortcut "Mission Control".
#   - already running on 4719: just opens it in the default browser
#   - not running: starts scripts\start.ps1 hidden (it keeps the service alive and restarts it after a crash),
#     waits until the site answers, then opens it
#   powershell -ExecutionPolicy Bypass -File scripts\launch-desktop.ps1 [-NoBrowser]
param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$url = 'http://127.0.0.1:4719'
$start = Join-Path $PSScriptRoot 'start.ps1'
$logDir = Join-Path $env:LOCALAPPDATA 'ProjMissionControl\logs'

function Test-Up {
  try { (Invoke-WebRequest "$url/api/bootstrap" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $false }
}

if (-not (Test-Up)) {
  if (-not (Get-NetTCPConnection -LocalPort 4719 -State Listen -ErrorAction SilentlyContinue)) {
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$start`"", '-Hidden')
  }
  # first run may build the UI first; give it up to three minutes
  $deadline = (Get-Date).AddMinutes(3)
  while (-not (Test-Up)) {
    if ((Get-Date) -gt $deadline) {
      Add-Type -AssemblyName PresentationFramework
      [System.Windows.MessageBox]::Show("Mission Control did not start within 3 minutes.`nLogs: $logDir", 'Mission Control', 'OK', 'Error') | Out-Null
      exit 1
    }
    Start-Sleep -Milliseconds 700
  }
}

if (-not $NoBrowser) { Start-Process $url }
