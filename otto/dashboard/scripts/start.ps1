# Start Mission Control and keep it running.
#   powershell -ExecutionPolicy Bypass -File scripts\start.ps1           # foreground
#   powershell -ExecutionPolicy Bypass -File scripts\start.ps1 -Hidden   # used by the autostart task
# Exit code 75 from the service means "restart me" (Settings -> Restart). Any other exit stops the loop
# unless it was a crash, which is retried with backoff (max 5 in 10 minutes).
param([switch]$Hidden, [switch]$NoBuild)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$logDir = Join-Path $env:LOCALAPPDATA 'ProjMissionControl\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$out = Join-Path $logDir 'service-stdout.log'

if (-not $NoBuild -and -not (Test-Path (Join-Path $repo 'dist\web\index.html'))) {
  Write-Host 'Building the UI (first run)...'
  & npm run build:web | Out-Host
}

$crashes = @()
while ($true) {
  $existing = Get-NetTCPConnection -LocalPort 4719 -State Listen -ErrorAction SilentlyContinue
  if ($existing) { Write-Host 'Mission Control is already running on http://127.0.0.1:4719'; exit 0 }
  Write-Host "$(Get-Date -Format s) starting Mission Control on http://127.0.0.1:4719"
  $p = Start-Process -FilePath 'node' -ArgumentList 'server/main.ts' -WorkingDirectory $repo -NoNewWindow:(-not $Hidden) -WindowStyle $(if ($Hidden) { 'Hidden' } else { 'Normal' }) -PassThru -RedirectStandardOutput $out -RedirectStandardError "$out.err"
  $p.PriorityClass = 'BelowNormal'
  $p.WaitForExit()
  $code = $p.ExitCode
  if ($code -eq 75) { Write-Host 'restart requested'; continue }
  if ($code -eq 0) { Write-Host 'stopped cleanly'; exit 0 }
  $now = Get-Date
  $crashes = @($crashes | Where-Object { ($now - $_).TotalMinutes -lt 10 }) + $now
  if ($crashes.Count -gt 5) { Write-Host "exited with $code five times in 10 minutes - giving up (see $logDir)"; exit $code }
  $wait = [math]::Min(60, [math]::Pow(2, $crashes.Count))
  Write-Host "exited with $code - restarting in $wait s"
  Start-Sleep -Seconds $wait
}
