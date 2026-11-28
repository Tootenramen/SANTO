# Starts SANTO Mission Control (if it is not already up) and opens it in the browser.
# -NoOpen is used by the logon task.
param([switch]$NoOpen)
$app  = 'C:\Users\gusta\Desktop\SANTO\otto\dashboard'
$env:OTTO_ROOT = 'C:\Users\gusta\Desktop\SANTO\app'
$urlFile = Join-Path $env:OTTO_ROOT 'Saved\otto_mission_control_url.txt'
function Test-Up { try { $u = (Get-Content $urlFile -Raw).Trim(); Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 4 | Out-Null; return $u } catch { return $null } }
$url = Test-Up
if (-not $url) {
    Start-Process node -ArgumentList 'server/main.ts' -WorkingDirectory $app -WindowStyle Hidden
    foreach ($i in 1..30) { Start-Sleep 2; $url = Test-Up; if ($url) { break } }
}
if (-not $url) { Write-Host 'Mission Control did not answer within 60 s.'; exit 1 }
Write-Host $url
if (-not $NoOpen) { Start-Process $url }
