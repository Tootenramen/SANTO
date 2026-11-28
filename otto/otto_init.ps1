<#
.SYNOPSIS
  Deploys OTTO into a project: the control plane, the hooks, the profile, the rules, an OFF switch, and a proof run.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File otto_init.ps1 -Target C:\code\myapp
  powershell -ExecutionPolicy Bypass -File otto_init.ps1 -Target C:\code\web -Profile node-web
  powershell -ExecutionPolicy Bypass -File otto_init.ps1 -Target C:\code\myapp -DryRun

.DESCRIPTION
  - Copies Tools\ (control scripts, hooks, locks, selfcheck, fixtures, dashboard) into <Target>\Tools.
  - Wires the hooks (<Target>\.claude\settings.json, <Target>\.codex\hooks.json) and the agent definitions.
  - Installs the chosen profile as Tools\otto_profile.json (profiles\<name>.json, or the generic default).
  - Writes starter CLAUDE.md, 00_RULES.md, BACKLOG.md and 00_BIBLE.md only when they do not exist.
  - Leaves the machine OFF: it creates Tools\OTTO_STOP. Only `otto_ctl.ps1 on` removes it.
  - Runs `python Tools\otto_selfcheck.py` in the target and reports the verdict.
  Nothing existing is overwritten unless -Force. Nothing is committed, pushed or started.
#>
param(
    [Parameter(Mandatory = $true)][string]$Target,
    [string]$Profile = 'generic',
    [switch]$Force,
    [switch]$DryRun,
    [switch]$SkipSelfcheck
)
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
$report = New-Object System.Collections.Generic.List[string]
function Say([string]$m) { $report.Add($m); Write-Host $m }

if (-not (Test-Path $Target)) { throw "Target '$Target' does not exist. Create the project folder first." }
$Target = (Resolve-Path $Target).Path
if ($Target.TrimEnd('\') -eq $src.TrimEnd('\')) { throw 'Target is the OTTO folder itself.' }

$profileFile = if ($Profile -eq 'generic') { Join-Path $src 'core\otto_profile.json' } else { Join-Path $src "profiles\$Profile.json" }
if (-not (Test-Path $profileFile)) {
    $known = @('generic') + @(Get-ChildItem (Join-Path $src 'profiles') -Filter *.json -ErrorAction SilentlyContinue | ForEach-Object { $_.BaseName })
    throw "Unknown profile '$Profile'. Known: $($known -join ', ')"
}

function Put([string]$from, [string]$to, [bool]$overwrite) {
    if ((Test-Path $to) -and -not $overwrite -and -not $Force) { Say "  kept     $($to.Substring($Target.Length + 1))  (exists; -Force replaces)"; return }
    if ($DryRun) { Say "  would put $($to.Substring($Target.Length + 1))"; return }
    $dir = Split-Path -Parent $to
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
    Copy-Item -LiteralPath $from -Destination $to -Force
    Say "  put      $($to.Substring($Target.Length + 1))"
}
function PutText([string]$text, [string]$to) {
    if (Test-Path $to) { Say "  kept     $($to.Substring($Target.Length + 1))  (exists)"; return }
    if ($DryRun) { Say "  would write $($to.Substring($Target.Length + 1))"; return }
    $dir = Split-Path -Parent $to
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
    [System.IO.File]::WriteAllText($to, $text, $utf8)
    Say "  wrote    $($to.Substring($Target.Length + 1))"
}

Say "OTTO init -> $Target   (profile: $Profile$(if ($DryRun) { ', DRY RUN' }))"
$tools = Join-Path $Target 'Tools'

Say 'control plane, hooks, locks:'
foreach ($g in 'core', 'hooks', 'locks') {
    Get-ChildItem (Join-Path $src $g) -File | Where-Object { $_.Name -notin 'settings.json', 'hooks.json', 'otto_profile.json', 'otto_categories.json', 'otto_pricing.json' } |
        ForEach-Object { Put $_.FullName (Join-Path $tools $_.Name) $true }
}
Put (Join-Path $src 'tests\otto_selfcheck.py') (Join-Path $tools 'otto_selfcheck.py') $true
Put (Join-Path $src 'tests\otto_supervisor_test.ps1') (Join-Path $tools 'otto_supervisor_test.ps1') $true
Get-ChildItem (Join-Path $src 'tests\fixtures') -File | ForEach-Object { Put $_.FullName (Join-Path $tools "otto_fixtures\$($_.Name)") $true }
# Mission Control (the full app) and the zero-dependency lite view: whole trees, never node_modules / dist / .git
function PutTree([string]$from, [string]$toRoot) {
    $skip = '\\(node_modules|dist|\.git|\.vs)(\\|$)'
    Get-ChildItem -LiteralPath $from -Recurse -File | Where-Object { $_.FullName.Substring($from.Length) -notmatch $skip } | ForEach-Object {
        Put $_.FullName (Join-Path $toRoot $_.FullName.Substring($from.Length + 1)) $true
    }
}
PutTree (Join-Path $src 'dashboard') (Join-Path $tools 'otto_dashboard')
PutTree (Join-Path $src 'dashboard-lite') (Join-Path $tools 'otto_dashboard_lite')

Say 'project-owned configuration (never overwritten without -Force):'
Put $profileFile (Join-Path $tools 'otto_profile.json') $false
Put (Join-Path $src 'core\otto_categories.json') (Join-Path $tools 'otto_categories.json') $false
Put (Join-Path $src 'core\otto_pricing.json') (Join-Path $tools 'otto_pricing.json') $false

Say 'hook wiring and agents:'
$settings = Join-Path $Target '.claude\settings.json'
if ((Test-Path $settings) -and -not $Force) {
    Put (Join-Path $src 'hooks\settings.json') (Join-Path $Target '.claude\settings.otto.json') $true
    Say '  NOTE     .claude\settings.json already exists: merge the "hooks" block from settings.otto.json by hand.'
} else { Put (Join-Path $src 'hooks\settings.json') $settings $true }
Put (Join-Path $src 'hooks\hooks.json') (Join-Path $Target '.codex\hooks.json') $false
Get-ChildItem (Join-Path $src 'agents') -Filter *.md   | ForEach-Object { Put $_.FullName (Join-Path $Target ".claude\agents\$($_.Name)") $false }
Get-ChildItem (Join-Path $src 'agents') -Filter *.toml | ForEach-Object { Put $_.FullName (Join-Path $Target ".codex\agents\$($_.Name)") $false }

Say 'starter documents (only when missing):'
Put (Join-Path $src 'docs\00_RULES.md') (Join-Path $Target '00_RULES.md') $false
Put (Join-Path $src 'docs\CLAUDE.md') (Join-Path $Target 'CLAUDE.md') $false
PutText "# BACKLOG.md - what to work on, in order`n`n> Agents pull from the top. Add what you discover. Tick items off with the proof line.`n`n## FOR THE DIRECTOR - waiting for you`n`n- (nothing yet)`n`n## P0`n`n- [ ] <the first thing that must be true for the product to exist>`n" (Join-Path $Target 'BACKLOG.md')
PutText "# 00_BIBLE.md - intent`n`nWhat this product is, who it is for, what done looks like, and what it must never do.`n`n## The product`n`n<one paragraph>`n`n## Done looks like`n`n- <observable, provable statements>`n" (Join-Path $Target '00_BIBLE.md')

Say 'the switch:'
$stop = Join-Path $tools 'OTTO_STOP'
if (-not (Test-Path $stop)) {
    if (-not $DryRun) { [System.IO.File]::WriteAllText($stop, '', $utf8) }
    Say '  created  Tools\OTTO_STOP  (machine is OFF; only otto_ctl.ps1 on removes it)'
} else { Say '  kept     Tools\OTTO_STOP' }

if (-not $DryRun -and -not $SkipSelfcheck) {
    Say 'proof run (python Tools\otto_selfcheck.py in the target):'
    $py = (Get-Command python -ErrorAction SilentlyContinue)
    if (-not $py) { $py = Get-Command python3 -ErrorAction SilentlyContinue }
    if (-not $py) { Say '  SKIPPED  python not found on PATH' }
    else {
        $out = & $py.Source -I (Join-Path $tools 'otto_selfcheck.py') 2>&1 | Out-String
        $verdict = ($out -split "`r?`n" | Where-Object { $_ -match '^otto_selfcheck:' } | Select-Object -Last 1)
        if ($LASTEXITCODE -eq 0) { Say "  PASS     $verdict" } else { Say "  FAIL     $verdict"; Say ($out.Substring(0, [Math]::Min(1500, $out.Length))) }
    }
}

Say ''
Say 'Mission Control: cd Tools\otto_dashboard ; npm install ; npm run build:web ; npm start   (http://127.0.0.1:4719)'
Say '   or the zero-dependency view:  node Tools\otto_dashboard_lite\otto_dashboard.mjs --root .'
Say 'Next: edit Tools\otto_categories.json (your lanes), Tools\otto_profile.json (what launches / builds), CLAUDE.md,'
Say '      00_BIBLE.md, BACKLOG.md. Then: powershell -File Tools\otto_ctl.ps1 status   and, when ready, on.'
if (-not $DryRun) { try { [System.IO.File]::WriteAllLines((Join-Path $tools 'otto_init.log'), $report.ToArray(), $utf8) } catch { } }
