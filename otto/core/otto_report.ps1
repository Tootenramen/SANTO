<#
otto_report.ps1 - what is the Otto operation doing right now? No chat needed, no model calls, no usage.

    powershell -ExecutionPolicy Bypass -File Tools\otto_report.ps1              # status + last 12 commits
    powershell -ExecutionPolicy Bypass -File Tools\otto_report.ps1 -Commits 30  # more history
    powershell -ExecutionPolicy Bypass -File Tools\otto_report.ps1 -Since '2026-10-05 00:00'

Reads: Mission Control's /api/operation (127.0.0.1:4719) when it is up, else otto_ctl.ps1 status; the git log;
whether the watched app (profile watch_processes) is running; the held locks. It starts and stops nothing.
#>
param(
    [int]$Commits = 12,
    [string]$Since = ''
)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Trim([string]$s, [int]$n) { if ($s.Length -le $n) { $s } else { $s.Substring(0, $n - 1) + '...' } }

Write-Host ''
Write-Host ('OTTO REPORT  ' + (Get-Date).ToString('ddd yyyy-MM-dd HH:mm')) -ForegroundColor Cyan
Write-Host ('-' * 78)

$op = $null
try { $op = Invoke-RestMethod -Uri 'http://127.0.0.1:4719/api/operation' -TimeoutSec 5 } catch { }
if ($op) {
    $sup = $op.machine.supervisor
    Write-Host ('Machine : ' + $(if ($op.machine.on) { 'ON' } else { 'OFF' }) + '   supervisor ' + $(if ($sup.running) { "running (heartbeat $($sup.ageSec)s ago)" } else { 'NOT running' }))
    foreach ($c in $op.categories) {
        $color = switch ($c.state) { 'working' { 'Green' } 'off' { 'DarkGray' } default { 'Yellow' } }
        Write-Host ''
        Write-Host ('{0,-22} {1}' -f $c.id, $c.stateLabel) -ForegroundColor $color
        Write-Host ('  ' + (Trim $c.sentence 300))
        if ($c.lastActivityAt) { Write-Host ('  last activity ' + ([datetime]$c.lastActivityAt).ToLocalTime().ToString('HH:mm')) -ForegroundColor DarkGray }
    }
} else {
    Write-Host 'Mission Control is not answering on 4719; using the control script instead.' -ForegroundColor Yellow
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'otto_ctl.ps1') status
}

Write-Host ''
Write-Host ('-' * 78)
$prof = $null; try { $prof = Get-Content (Join-Path (Split-Path -Parent $PSScriptRoot) 'Tools\otto_profile.json') -Raw -Encoding UTF8 | ConvertFrom-Json } catch { }
$label = 'app'; if ($prof -and $prof.watch_label) { $label = [string]$prof.watch_label }
$running = @(); if ($prof -and $prof.watch_processes) { foreach ($w in @($prof.watch_processes)) { $running += @(Get-Process -Name $w -ErrorAction SilentlyContinue) } }
if ($running.Count -gt 0) { Write-Host "${label}: RUNNING x$($running.Count) (a worker build may need it closed)" -ForegroundColor Yellow } else { Write-Host "${label}: not running" }

$locks = & bash Tools/otto_lock.sh status 2>$null
if ($locks) { Write-Host 'Locks:'; $locks | Select-Object -First 8 | ForEach-Object { Write-Host ('  ' + (Trim $_ 150)) } }

Write-Host ''
Write-Host 'Commits:' -ForegroundColor Cyan
$gitArgs = @('log', '--format=%ad  %s', '--date=format:%a %H:%M')
if ($Since) { $gitArgs += "--since=$Since" } else { $gitArgs += @('-n', $Commits) }
git @gitArgs | ForEach-Object { Write-Host ('  ' + (Trim $_ 200)) }

$dirty = git status --short | Where-Object { $_ -notmatch '^\?\?' }
if ($dirty) { Write-Host ''; Write-Host 'Uncommitted (tracked):' -ForegroundColor Cyan; $dirty | Select-Object -First 10 | ForEach-Object { Write-Host ('  ' + $_) } }
Write-Host ''
