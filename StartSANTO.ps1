# Starts the SANTO app (if it is not already up) and opens it. -Unlock gives this browser the key to Claude Code again.
param([switch]$Unlock)
$root='C:\Users\gusta\Desktop\SANTO\app'
# Local model tokens: read from your Windows user settings, so the app sees them even if this shell started earlier.
foreach ($n in 'SANTO_LABASE_TOKEN','SANTO_VERDE_TOKEN') { $v = [Environment]::GetEnvironmentVariable($n,'User'); if ($v) { Set-Item "env:$n" $v.Trim() } }
# Claude Code inside SANTO: its own local program, running your installed and signed-in Claude Code on this folder.
$claude = $false; $claudeData = "$env:LOCALAPPDATA\SantoClaude"
function Test-Claude { try { Invoke-WebRequest 'http://127.0.0.1:4760/' -UseBasicParsing -TimeoutSec 4 | Out-Null; $true } catch { $false } }
if (Get-Command claude -ErrorAction SilentlyContinue) {
    if (-not (Test-Claude)) {
        Start-Process node -ArgumentList 'otto\claude\server.mjs' -WorkingDirectory 'C:\Users\gusta\Desktop\SANTO' -WindowStyle Hidden
        foreach ($i in 1..10) { Start-Sleep 1; if (Test-Claude) { break } }
    }
    $claude = Test-Claude
    if ($claude) { $env:SANTO_CLAUDE_URL = 'http://127.0.0.1:4760' }
}
# Developer Mode links to Mission Control (its own local program); the console only points a new tab at it.
$env:SANTO_MISSION_CONTROL_URL = 'http://127.0.0.1:4758'
function Test-Up { try { Invoke-WebRequest 'http://127.0.0.1:4782/' -UseBasicParsing -TimeoutSec 4 | Out-Null; $true } catch { $false } }
if (-not (Test-Up)) {
    Start-Process node -ArgumentList '--disable-warning=ExperimentalWarning server/main.ts' -WorkingDirectory $root -WindowStyle Hidden
    foreach ($i in 1..30) { Start-Sleep 2; if (Test-Up) { break } }
}
if (-not (Test-Up)) { Write-Host 'SANTO did not answer on 4782.'; exit 1 }
# The first time, one tab hands this browser the Claude key. It travels in the #k= part, which is not sent anywhere.
if ($claude -and ($Unlock -or -not (Test-Path "$claudeData\unlocked"))) {
    Start-Process "http://127.0.0.1:4760/#k=$((Get-Content "$claudeData\key" -Raw).Trim())"
    New-Item -ItemType File "$claudeData\unlocked" -Force | Out-Null
    Start-Sleep 2
}
# First run only: the one-time setup token goes in the URL fragment so you can create your admin user.
$t = (Get-Content "$root\data\api.token" -Raw).Trim()
Start-Process "http://127.0.0.1:4782/#token=$t"

