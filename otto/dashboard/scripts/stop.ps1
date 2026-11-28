# Stop Mission Control cleanly (the service checkpoints its database on shutdown).
$ErrorActionPreference = 'SilentlyContinue'
$base = 'http://127.0.0.1:4719'
try {
  $boot = Invoke-RestMethod -Uri "$base/api/bootstrap" -TimeoutSec 5
  Invoke-RestMethod -Method Post -Uri "$base/api/system/shutdown" -Headers @{ 'X-PROJECT-CSRF' = $boot.csrf } -ContentType 'application/json' -Body '{}' -TimeoutSec 5 | Out-Null
  Write-Host 'Shutdown requested.'
  for ($i = 0; $i -lt 20; $i++) { if (-not (Get-NetTCPConnection -LocalPort 4719 -State Listen -ErrorAction SilentlyContinue)) { Write-Host 'Stopped.'; exit 0 }; Start-Sleep -Milliseconds 500 }
} catch { }
$c = Get-NetTCPConnection -LocalPort 4719 -State Listen -ErrorAction SilentlyContinue
if ($c) { Stop-Process -Id $c.OwningProcess -Force; Write-Host 'Stopped (forced).' } else { Write-Host 'Not running.' }
