<#
otto_rotate.ps1 - a few categories work at a time, the rest wait their turn. DIRECTOR, 2026-09-29: "make otto mc work on
one section at a time"; 2026-09-30: two at a time, because one worker mostly waits on game launches and the nightly and
leaves the plan idle. Five in parallel emptied the 5-hour window in about an hour and never reached the context needed to test.

    powershell -ExecutionPolicy Bypass -File Tools\otto_rotate.ps1 [-DryRun] [-Reset] [-Prepare] [-SlotCount 2]

It is a turn-taker on top of the supervised operation, not a second supervisor: it only creates and removes the
per-category stop markers through otto_ctl.ps1 (off -Category / on -Category), which is the sanctioned switch.
The supervisor and the drivers are untouched. The global machine switch is left alone (the usage governor owns it).
Game launches and builds of two active categories serialise on the shared build/editor locks.

  A category's TURN ends when it finishes one session (its driver is between sessions), or declares its queue idle,
  or it has been stuck starting for 45 minutes. Then the next category in ORDER that is not already active takes its slot.
  A driver mid-session is never interrupted: sessions end on their own at ~95% context or when the governor stops them.
State: Saved\otto_orchestrator\rotation.json ({ slots: [ {id, since, lastCycle} ] }; the older { active } form is read
and upgraded). One line per decision: Saved\otto_orchestrator\rotation.log. Called by otto_governor.ps1 every tick
while the machine is on; -Prepare re-asserts the holds while the machine is still off, before it is turned on.
#>
param([switch]$DryRun, [switch]$Reset, [switch]$Prepare, [int]$SlotCount = 2)
$root = Split-Path -Parent $PSScriptRoot
$orch = Join-Path $root 'Saved\otto_orchestrator'
New-Item -ItemType Directory -Force $orch | Out-Null
$stateFile = Join-Path $orch 'rotation.json'
$logFile = Join-Path $orch 'rotation.log'
$ctl = Join-Path $root 'Tools\otto_ctl.ps1'
$stopAll = Join-Path $root 'Tools\OTTO_STOP'
# turn order: the registry's optional "rotation_order" (ids, most valuable first), else the order of its categories
$order = @()
try {
    $regj = Get-Content (Join-Path $root 'Tools\otto_categories.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($regj.PSObject.Properties.Name -contains 'rotation_order') { $order = @($regj.rotation_order | ForEach-Object { [string]$_ }) }
    if ($order.Count -eq 0) { $order = @($regj.categories | ForEach-Object { [string]$_.id }) }
} catch { }
# DIRECTOR focus: Tools\OTTO_FOCUS lists the only categories that may take a turn, one per line
$focusFile = Join-Path $root 'Tools\OTTO_FOCUS'
if (Test-Path $focusFile) {
    $focus = @(Get-Content $focusFile | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') })
    $kept = @($order | Where-Object { $focus -contains $_ })
    if ($kept.Count -gt 0) { $order = $kept; $SlotCount = [Math]::Min($SlotCount, $order.Count) }
}

function Log([string]$m) { $l = "$((Get-Date).ToString('s'))  $m"; if (-not $DryRun) { Add-Content -Path $logFile -Value $l -Encoding utf8 }; Write-Output $l }
function Get-Driver([string]$id) {
    $f = Join-Path $root "Saved\otto_sessions\$id\driver_state.json"
    if (Test-Path $f) { try { return Get-Content $f -Raw | ConvertFrom-Json } catch { } }
    return $null
}
function Cyc([string]$id) { $d = Get-Driver $id; if ($d) { return [int]$d.cycle } else { return 0 } }
function Ctl([string]$verb, [string]$id) {
    if ($DryRun) { return }
    & powershell -NoProfile -ExecutionPolicy Bypass -File $ctl $verb -Category $id | Out-Null
}
function New-Slot([string]$id) { [pscustomobject]@{ id = $id; since = (Get-Date).ToString('s'); lastCycle = (Cyc $id) } }
function Save-State($slots) { if (-not $DryRun) { ([pscustomobject]@{ slots = @($slots) }) | ConvertTo-Json -Depth 4 | Set-Content -Path $stateFile -Encoding utf8 } }
function Next-Free([string]$after, $slots) {
    $taken = @($slots | ForEach-Object { $_.id })
    $i = [array]::IndexOf($order, $after)
    for ($k = 1; $k -le $order.Count; $k++) {
        $c = $order[(($i + $k) % $order.Count)]
        if ($taken -notcontains $c) { return $c }
    }
    return $null
}

if ((Test-Path $stopAll) -and -not $Prepare) { Write-Output 'machine off (global marker); rotation does nothing'; return }

# read state, upgrading the older single-slot form
$slots = @()
if ((Test-Path $stateFile) -and -not $Reset) {
    try {
        $st = Get-Content $stateFile -Raw | ConvertFrom-Json
        if ($st.slots) { $slots = @($st.slots) }
        elseif ($st.active) { $slots = @([pscustomobject]@{ id = [string]$st.active; since = [string]$st.since; lastCycle = [int]$st.lastCycle }) }
    } catch { }
}
$slots = @($slots | Where-Object { $order -contains [string]$_.id })
if ($slots.Count -eq 0) { $slots = @(New-Slot $order[0]) }
# fill to the slot count
$filled = $false
while ($slots.Count -lt $SlotCount) {
    $n = Next-Free ([string]$slots[-1].id) $slots
    if (-not $n) { break }
    $slots += (New-Slot $n)
    $filled = $true
    Ctl 'on' $n
    Log "slot opened: $n takes the second slot"
}
$activeIds = @($slots | ForEach-Object { [string]$_.id })

if ($Prepare) {
    foreach ($id in $order) { if ($activeIds -notcontains $id) { Ctl 'off' $id } }
    foreach ($s in $slots) { Ctl 'on' ([string]$s.id) }
    # a new run of the machine starts fresh turns: the clock and the cycle baseline restart, or a driver state left over
    # from the last stop reads as 'stuck'
    foreach ($s in $slots) { $s.since = (Get-Date).ToString('s'); $s.lastCycle = (Cyc ([string]$s.id)) }
    Save-State $slots
    Log "prepare: $($activeIds -join ' + ') have the turn; the others are held"
    return
}

$changed = $filled
for ($k = 0; $k -lt $slots.Count; $k++) {
    $s = $slots[$k]; $id = [string]$s.id
    $d = Get-Driver $id
    $ageMin = ((Get-Date) - [datetime]$s.since).TotalMinutes
    $dstate = if ($d) { [string]$d.state } else { 'none' }
    $cycle = if ($d) { [int]$d.cycle } else { 0 }
    $finished = ($cycle -gt [int]$s.lastCycle) -and ($dstate -ne 'session-running') -and ($dstate -ne 'starting')
    $idle = ($dstate -eq 'idle-queue') -and ($ageMin -ge 5)
    $stuck = ($dstate -in @('starting', 'failure-backoff', 'quarantined', 'exited')) -and ($ageMin -ge 45)
    $reason = if ($finished) { "finished cycle $cycle" } elseif ($idle) { 'queue idle' } elseif ($stuck) { "stuck in '$dstate' for $([int]$ageMin) min" } else { '' }
    if (-not $reason) { Log "$id keeps its slot (state '$dstate', cycle $cycle, $([int]$ageMin) min)"; continue }
    $next = Next-Free $id $slots
    if (-not $next) { Log "$id $reason, but every category is already active"; continue }
    Ctl 'off' $id
    Ctl 'on' $next
    $slots[$k] = New-Slot $next
    $changed = $true
    Log "rotate: $id -> $next ($reason)"
}
if ($changed) { Save-State $slots }


