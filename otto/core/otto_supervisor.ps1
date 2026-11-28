<#
otto_supervisor.ps1 - the OUTER supervisor for the parallel Otto workers. 2026-09-28. VIBE_CODEX.md sec62.

WHO OWNS WHICH RECOVERY DECISION
  - Each category DRIVER (Tools\otto_loop.ps1 -Category <id>) owns its own session lifecycle: starting the next
    session, handoff retries, failure backoff, usage-limit waits, idle queues.
  - THIS SUPERVISOR owns exactly one thing: a category whose driver process is GONE. It relaunches that driver,
    with backoff, a bounded number of times, and quarantines the category if it keeps dying.
  - A healthy driver between sessions, waiting, or idle is never touched. A quiet log is never a reason to act.

WHAT IT NEVER DOES
  - It never kills a process. Not a driver, not a session, not App. It reports a suspected stall and leaves it.
  - It never removes, replaces or ignores a stop marker. While Tools\OTTO_STOP exists it launches nothing;
    while Tools\OTTO_STOP_<id> exists it launches nothing for that category. Both outrank every launch path,
    including the logon task. The markers are tested again immediately before every single launch.
  - It PUTS BACK a stop marker that disappeared without 'otto_ctl.ps1 on' on record. Workers run with
    permissions bypassed, and no hook can see inside every command; a marker that a worker removed must not turn
    the machine on. otto_ctl.ps1 records every on and off in Saved\otto_orchestrator\switch.json. A marker
    created by hand is a stop and is honoured; a marker deleted by hand is restored within one pass.
  - It never breaks a lock. It reports who holds what.

ONE SUPERVISOR: a named mutex. A second copy (a person, the logon task, a recovery attempt) exits at once.

    powershell -ExecutionPolicy Bypass -File Tools\otto_supervisor.ps1            # run until stopped
    powershell -ExecutionPolicy Bypass -File Tools\otto_supervisor.ps1 -Once      # one pass, write status, exit
    powershell -ExecutionPolicy Bypass -File Tools\otto_supervisor.ps1 -Once -DryRun   # decide, launch nothing
Stop it: create Tools\OTTO_SUPERVISOR_STOP (it exits on its next pass; drivers are unaffected), or use
Tools\otto_ctl.ps1 supervisor-stop. Day-to-day control is Tools\otto_ctl.ps1.

WRITES (all under Saved\, never anything a worker owns):
    Saved\otto_orchestrator_status.md          the digest a person reads
    Saved\otto_orchestrator\status.json        the same facts for Mission Control
    Saved\otto_orchestrator\history\<date>.md  one line per meaningful transition
    Saved\otto_orchestrator\history\<stamp>_digest.md   a copy of the digest on transitions, at most every 10 min
    Saved\otto_orchestrator\incidents\<stamp>_<id>\     evidence kept when a driver is found dead
    Saved\otto_orchestrator\quarantine\<id>.json        a category isolated after repeated failure
    Saved\otto_orchestrator\supervisor_state.json       launch and failure bookkeeping
    Saved\otto_orchestrator\switch.json                 what the operator last asked for: on or off, and when
    Saved\otto_orchestrator\supervisor.log
#>
param(
    [int]$IntervalSeconds = 30,
    [switch]$Once,
    [switch]$DryRun,
    [string]$Root = '',
    [int]$MaxFailures = 3,             # driver deaths inside the window before the category is quarantined
    [int]$FailureWindowMinutes = 30,
    [int]$BackoffBaseSeconds = 60,     # wait after the first death; doubles each time, capped at 15 min
    [int]$QuietMinutes = 45,           # a running session whose transcript has not grown for this long is REPORTED
    [int]$HeartbeatMinutes = 2,        # the digest is rewritten at least this often even when nothing changed
    [string]$DriverScript = '',        # tests substitute a stub driver
    [string]$DriverExtraArgs = ''      # tests pass stub arguments; production leaves it empty
)
$ErrorActionPreference = 'Continue'
if (-not $Root) { $Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path) }
$Root = (Resolve-Path $Root).Path.TrimEnd('\')
# Optional local tuning: Tools\otto_supervisor.local.json (not in git) may set any of the parameters above by
# name. A value given on the command line wins. The isolated tests use this to shorten every wait.
$localCfg = Join-Path $Root 'Tools\otto_supervisor.local.json'
if (Test-Path $localCfg) {
    try {
        $lc = Get-Content $localCfg -Raw | ConvertFrom-Json
        foreach ($p in $lc.PSObject.Properties) {
            if ($PSBoundParameters.ContainsKey($p.Name)) { continue }
            if (@('IntervalSeconds', 'MaxFailures', 'FailureWindowMinutes', 'BackoffBaseSeconds', 'QuietMinutes', 'HeartbeatMinutes', 'DriverExtraArgs') -contains $p.Name) { Set-Variable -Name $p.Name -Value $p.Value -Scope Script }
        }
    } catch { }
}
if (-not $DriverScript) { $DriverScript = Join-Path $Root 'Tools\otto_loop.ps1' }
$tools = Join-Path $Root 'Tools'
$orch = Join-Path $Root 'Saved\otto_orchestrator'
$sessionsRoot = Join-Path $Root 'Saved\otto_sessions'
$digestFile = Join-Path $Root 'Saved\otto_orchestrator_status.md'
$statusJson = Join-Path $orch 'status.json'
$stateFile = Join-Path $orch 'supervisor_state.json'
$logFile = Join-Path $orch 'supervisor.log'
$notesFile = Join-Path $orch 'notes.md'
$stopAll = Join-Path $tools 'OTTO_STOP'
$stopSupervisor = Join-Path $tools 'OTTO_SUPERVISOR_STOP'
$switchFile = Join-Path $orch 'switch.json'
foreach ($d in @($orch, (Join-Path $orch 'history'), (Join-Path $orch 'incidents'), (Join-Path $orch 'quarantine'))) { New-Item -ItemType Directory -Force $d | Out-Null }
$utf8 = New-Object System.Text.UTF8Encoding($false)
$BYTES_PER_PERCENT = 647000.0
if ($env:OTTO_BYTES_PER_PERCENT) { try { $BYTES_PER_PERCENT = [double]$env:OTTO_BYTES_PER_PERCENT } catch { } }

$md5 = [System.Security.Cryptography.MD5]::Create()
$rootHash = ([System.BitConverter]::ToString($md5.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Root.ToLowerInvariant()))) -replace '-', '').Substring(0, 8)
$transcriptDir = Join-Path $env:USERPROFILE ('.claude\projects\' + ($Root -replace '[:\\ ]', '-').Replace('_', '-'))

function Write-Log([string]$msg) {
    $line = "$((Get-Date).ToString('s'))  $msg"
    try {
        if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 5MB)) { Move-Item -Force $logFile "$logFile.1" }
        Add-Content -Path $logFile -Value $line -Encoding utf8
    } catch { }
    Write-Host $line
}
function Write-Atomic([string]$path, [string]$text) {
    $tmp = "$path.$PID.tmp"
    $err = ''
    try { [System.IO.File]::WriteAllText($tmp, $text, $utf8) } catch { Write-Log "could not write $tmp : $($_.Exception.Message)"; return }
    for ($i = 0; $i -lt 10; $i++) {
        try {
            if ([System.IO.File]::Exists($path)) { [System.IO.File]::Replace($tmp, $path, [NullString]::Value) } else { [System.IO.File]::Move($tmp, $path) }
            return
        } catch { $err = $_.Exception.Message; Start-Sleep -Milliseconds 100 }
    }
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    Write-Log "could not write $path : $err"
}
function Read-Json([string]$path) {
    if (-not (Test-Path $path)) { return $null }
    try { return (Get-Content $path -Raw -ErrorAction Stop | ConvertFrom-Json) } catch { return $null }
}
function Add-History([string]$msg) {
    $f = Join-Path $orch ("history\" + (Get-Date -Format 'yyyy-MM-dd') + '.md')
    try { Add-Content -Path $f -Value ("- " + (Get-Date).ToString('s') + "  " + $msg) -Encoding utf8 } catch { }
    Write-Log $msg
}
function Test-MutexExists([string]$name) {
    $m = $null
    try {
        if ([System.Threading.Mutex]::TryOpenExisting($name, [ref]$m)) { $m.Dispose(); return $true }
    } catch { }
    return $false
}
function Get-Prop($obj, [string]$name) {
    if ($null -eq $obj) { return $null }
    $p = $obj.PSObject.Properties[$name]
    if ($p) { return $p.Value }
    return $null
}

if (-not $Once -and (Test-Path $stopSupervisor)) {
    Write-Host 'Tools\OTTO_SUPERVISOR_STOP is present - not starting. Remove it with: Tools\otto_ctl.ps1 supervisor-start'
    exit 0
}

# --- single instance --------------------------------------------------------------------------------------------
$mutex = $null
$holding = $false
if (-not $Once) {
    $mutexName = "Global\OTTO-Supervisor-$rootHash"
    $mutex = New-Object System.Threading.Mutex($false, $mutexName)
    try { $holding = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $holding = $true }
    if (-not $holding) {
        Write-Host "A supervisor for this project is already running (mutex $mutexName) - exiting."
        exit 0
    }
}

# --- bookkeeping that survives a supervisor restart -------------------------------------------------------------
$book = @{}     # category id -> @{ failures = [datetime[]]; lastLaunch = datetime; launches = int; lastState = string }
$saved = Read-Json $stateFile
if ($saved) {
    foreach ($p in $saved.PSObject.Properties) {
        $f = @()
        foreach ($t in @(Get-Prop $p.Value 'failures')) { if ($t) { try { $f += [datetime]$t } catch { } } }
        $ll = $null; try { if (Get-Prop $p.Value 'lastLaunch') { $ll = [datetime](Get-Prop $p.Value 'lastLaunch') } } catch { }
        $pd = $null; try { if (Get-Prop $p.Value 'pending') { $pd = [datetime](Get-Prop $p.Value 'pending') } } catch { }
        $book[$p.Name] = @{ failures = $f; lastLaunch = $ll; launches = [int](Get-Prop $p.Value 'launches'); lastState = [string](Get-Prop $p.Value 'lastState'); pending = $pd; ack = [string](Get-Prop $p.Value 'ack') }
    }
}
function Get-Book([string]$id) {
    if (-not $book.ContainsKey($id)) { $book[$id] = @{ failures = @(); lastLaunch = $null; launches = 0; lastState = ''; pending = $null; ack = '' } }
    return $book[$id]
}
function Save-Book {
    $o = [ordered]@{}
    foreach ($k in ($book.Keys | Sort-Object)) {
        $b = $book[$k]
        $o[$k] = [ordered]@{
            failures   = @($b.failures | ForEach-Object { $_.ToString('s') })
            lastLaunch = $(if ($b.lastLaunch) { $b.lastLaunch.ToString('s') } else { $null })
            launches   = $b.launches
            lastState  = $b.lastState
            pending    = $(if ($b.pending) { $b.pending.ToString('s') } else { $null })
            ack        = $b.ack
        }
    }
    Write-Atomic $stateFile ($o | ConvertTo-Json -Depth 5)
}

function Start-Driver([string]$id) {
    $cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -Category {1} -NoMissionControl' -f $DriverScript, $id
    if ($DriverExtraArgs) { $cmd = "$cmd $DriverExtraArgs" }
    # Win32_Process.Create gives the driver a clean environment built from the user's own registry settings and
    # makes it nobody's child: it outlives this supervisor, the logon task and any chat that asked for it.
    try {
        $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $Root } -ErrorAction Stop
        if ($r.ReturnValue -eq 0) { return [int]$r.ProcessId }
        Write-Log "Win32_Process.Create returned $($r.ReturnValue) for '$id'"
    } catch { Write-Log "Win32_Process.Create failed for '$id': $($_.Exception.Message)" }
    return 0
}

function Save-Incident([string]$id, [string]$why, $driverState) {
    $dir = Join-Path $orch ("incidents\" + (Get-Date -Format 'yyyy-MM-dd_HHmmss') + "_$id")
    try {
        New-Item -ItemType Directory -Force $dir | Out-Null
        $src = Join-Path $sessionsRoot $id
        foreach ($f in @('driver_state.json', 'hook_state.json', 'CYCLES.md', 'GUARD.md', 'subagents.json')) {
            $p = Join-Path $src $f
            if (Test-Path $p) { Copy-Item $p $dir -Force }
        }
        $live = Join-Path $src 'LIVE.md'
        if (Test-Path $live) { Get-Content $live -Tail 120 | Set-Content (Join-Path $dir 'LIVE_tail.md') -Encoding utf8 }
        $lastLog = Get-ChildItem $src -Filter '*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($lastLog) { Get-Content $lastLog.FullName -Tail 200 | Set-Content (Join-Path $dir ('log_tail_' + $lastLog.Name)) -Encoding utf8 }
        Set-Content (Join-Path $dir 'WHY.txt') -Value @("found: $((Get-Date).ToString('s'))", "category: $id", "reason: $why") -Encoding utf8
    } catch { Write-Log "could not save incident for '$id': $($_.Exception.Message)" }
    return $dir
}

function Get-Section([string]$text, [string]$startPattern, [int]$maxLines) {
    $out = New-Object System.Collections.Generic.List[string]
    $on = $false
    foreach ($l in ($text -split "`r?`n")) {
        if (-not $on) { if ($l -match $startPattern) { $on = $true }; continue }
        if ($l -match '^=== ') { break }
        if ($out.Count -ge $maxLines) { $out.Add('  ...'); break }
        $out.Add($l)
    }
    return $out.ToArray()
}

# --- one pass ---------------------------------------------------------------------------------------------------
function Invoke-Pass {
    $now = Get-Date
    $problems = New-Object System.Collections.Generic.List[string]
    $registry = Read-Json (Join-Path $tools 'otto_categories.json')
    $cats = @()
    if ($registry -and (Get-Prop $registry 'categories')) { $cats = @($registry.categories) } else { $problems.Add('Tools\otto_categories.json is missing or unreadable - no category can be supervised') }
    $ids = @($cats | ForEach-Object { $_.id })
    if (@($ids | Select-Object -Unique).Count -ne $ids.Count) { $problems.Add('duplicate category ids in Tools\otto_categories.json') }

    # an operator asked for a quarantined category to be released (Tools\otto_ctl.ps1 unquarantine <id>)
    foreach ($cl in @(Get-ChildItem (Join-Path $orch 'quarantine') -Filter '*.clear' -ErrorAction SilentlyContinue)) {
        if ($DryRun) { continue }
        $cid = $cl.BaseName
        Remove-Item (Join-Path $orch "quarantine\$cid.json") -Force -ErrorAction SilentlyContinue
        $cb = Get-Book $cid
        $cb.failures = @(); $cb.lastState = ''; $cb.pending = $null
        $cds = Read-Json (Join-Path $sessionsRoot "$cid\driver_state.json")
        $cb.ack = [string](Get-Prop $cds 'updated')
        Remove-Item $cl.FullName -Force -ErrorAction SilentlyContinue
        Add-History "UNQUARANTINED $cid - failure count reset at an operator's request"
    }

    # --- the switch: what the operator last asked for. A marker that is gone without an 'on' on record is put back.
    $sw = Read-Json $switchFile
    $swNew = [ordered]@{ global = $null; categories = [ordered]@{}; restored = @() }
    foreach ($r in @(Get-Prop $sw 'restored')) { if ($r) { $swNew.restored += [ordered]@{ what = [string](Get-Prop $r 'what'); at = [string](Get-Prop $r 'at') } } }
    $swDirty = $false
    function Resolve-Switch([string]$what, [string]$marker, $entry) {
        # returns the entry to keep: @{ state; at; by }
        $present = Test-Path $marker
        $state = [string](Get-Prop $entry 'state')
        $at = $null; try { if (Get-Prop $entry 'at') { $at = [datetime](Get-Prop $entry 'at') } } catch { }
        if (-not $state) {
            $script:swDirtyFlag = $true
            return [ordered]@{ state = $(if ($present) { 'off' } else { 'on' }); at = (Get-Date).ToString('s'); by = 'first seen by the supervisor' }
        }
        if ($state -eq 'off' -and -not $present) {
            # give otto_ctl.ps1 off a moment: it records 'off' and then creates the marker
            if ($at -and ((Get-Date) - $at).TotalSeconds -lt 5) { return $entry }
            if (-not $DryRun) {
                New-Item -ItemType File -Force $marker | Out-Null
                Add-History "STOP MARKER RESTORED - $what disappeared without 'otto_ctl.ps1 on'. Only 'on' turns it on."
                $script:swRestored += [ordered]@{ what = $what; at = (Get-Date).ToString('s') }
                $script:swDirtyFlag = $true
            }
            return $entry
        }
        if ($state -eq 'on' -and $present) {
            $mt = (Get-Item $marker).LastWriteTime
            if (-not $at -or $mt -gt $at) {
                # a stop created by hand, or by a worker: a stop is always honoured
                $script:swDirtyFlag = $true
                return [ordered]@{ state = 'off'; at = (Get-Date).ToString('s'); by = 'a stop marker appeared' }
            }
        }
        return $entry
    }
    $script:swDirtyFlag = $false; $script:swRestored = @()
    $swNew.global = Resolve-Switch 'Tools\OTTO_STOP' $stopAll (Get-Prop $sw 'global')
    foreach ($cc in $cats) {
        $cid2 = [string]$cc.id
        $swNew.categories[$cid2] = Resolve-Switch "Tools\OTTO_STOP_$cid2" (Join-Path $tools "OTTO_STOP_$cid2") (Get-Prop (Get-Prop $sw 'categories') $cid2)
    }
    $swNew.restored = @(@($swNew.restored) + @($script:swRestored) | Select-Object -Last 20)
    if ($script:swDirtyFlag -and -not $DryRun) { Write-Atomic $switchFile ($swNew | ConvertTo-Json -Depth 6) }
    foreach ($r in @($swNew.restored)) {
        $ra = $null; try { $ra = [datetime]$r.at } catch { }
        if ($ra -and ($now - $ra).TotalHours -lt 24) { $problems.Add("$($r.what) disappeared at about $($r.at) without 'otto_ctl.ps1 on' and was put back. If that was you, turn it on with: Tools\otto_ctl.ps1 on") }
    }

    # a value left in the user environment reaches every session the drivers start
    foreach ($n in 'OTTO_HOOK_OFF', 'OTTO_GUARD_ROOT', 'OTTO_WORK_PCT', 'OTTO_VERIFY_PCT', 'OTTO_BYTES_PER_PERCENT', 'OTTO_MAX_BLOCKS', 'OTTO_LOOP', 'OTTO_CATEGORY') {
        foreach ($scope in 'User', 'Machine') {
            $v = $null; try { $v = [Environment]::GetEnvironmentVariable($n, $scope) } catch { }
            if ($v) { $problems.Add("$n=$v is set in the $scope environment. It changes what the hooks do in every worker session. Remove it unless you set it on purpose.") }
        }
    }
    $ge = Join-Path $orch 'guard_errors.log'
    if (Test-Path $ge) {
        $gn = @(Get-Content $ge).Count
        if ($gn) { $problems.Add("the guard hook failed open $gn time(s): see Saved\otto_orchestrator\guard_errors.log") }
    }

    $globalStop = Test-Path $stopAll
    $procs = @()
    try { $procs = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe' OR Name='claude.exe'" -ErrorAction Stop | Select-Object ProcessId, ParentProcessId, Name, CommandLine, CreationDate) } catch { $problems.Add("process list unavailable: $($_.Exception.Message)") }

    # shared resources, read only
    $locks = @()
    foreach ($lf in @(Get-ChildItem (Join-Path $Root '.otto_locks') -Filter '*.lock' -Force -ErrorAction SilentlyContinue)) {
        $t = Get-Content $lf.FullName -ErrorAction SilentlyContinue
        $holder = ($t | Where-Object { $_ -like 'holder=*' } | Select-Object -First 1) -replace '^holder=', ''
        $why = ($t | Where-Object { $_ -like 'why=*' } | Select-Object -First 1) -replace '^why=', ''
        $ep = ($t | Where-Object { $_ -like 'epoch=*' } | Select-Object -First 1) -replace '^epoch=', ''
        $age = $null; try { $age = [int](([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [long]$ep) / 60) } catch { }
        $locks += [ordered]@{ lock = $lf.BaseName; holder = $holder; why = $why; ageMinutes = $age }
    }
    $claims = @()
    foreach ($cf in @(Get-ChildItem (Join-Path $Root '.otto_locks\checkouts') -Filter '*.claim' -Force -ErrorAction SilentlyContinue)) {
        $t = Get-Content $cf.FullName -ErrorAction SilentlyContinue
        $holder = ($t | Where-Object { $_ -like 'holder=*' } | Select-Object -First 1) -replace '^holder=', ''
        $path = ($t | Where-Object { $_ -like 'path=*' } | Select-Object -First 1) -replace '^path=', ''
        $ep = ($t | Where-Object { $_ -like 'epoch=*' } | Select-Object -First 1) -replace '^epoch=', ''
        $age = $null; try { $age = [int](([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [long]$ep) / 60) } catch { }
        $claims += [ordered]@{ path = $path; holder = $holder; ageMinutes = $age }
    }

    $workers = @()
    foreach ($c in $cats) {
        $id = [string]$c.id
        $b = Get-Book $id
        $dir = Join-Path $sessionsRoot $id
        $promptFile = Join-Path $tools "otto\$id\NEXT_SESSION_PROMPT.md"
        $catStop = Test-Path (Join-Path $tools "OTTO_STOP_$id")
        $quarantineFile = Join-Path $orch "quarantine\$id.json"
        # mutex first, state second: a driver that exits between the two is then seen with its final state
        $alive = Test-MutexExists "Global\OTTO-Driver-$rootHash-$id"
        $ds = Read-Json (Join-Path $dir 'driver_state.json')
        $dsState = [string](Get-Prop $ds 'state')
        $driverPid = $null
        if ($alive -and $ds) { $driverPid = Get-Prop $ds 'pid' }
        $sessionId = [string](Get-Prop $ds 'sessionId')

        # sessions that belong to this category: claude.exe -p --name <id>, and for certainty the pinned session id
        $sessions = @($procs | Where-Object { $_.Name -eq 'claude.exe' -and $_.CommandLine -and ($_.CommandLine -match ('--name\s+"?' + [regex]::Escape($id) + '"?(\s|$)')) -and ($_.CommandLine -match '(\s|^)-p(\s|$)') })
        $pinned = @($sessions | Where-Object { $sessionId -and $_.CommandLine -match [regex]::Escape($sessionId) })
        $orphans = @()
        if (-not $alive) { $orphans = $sessions }

        # context of the pinned session, measured exactly as the hooks measure it
        $contextPct = $null; $transcriptAgeMin = $null
        if ($sessionId) {
            $tp = Join-Path $transcriptDir "$sessionId.jsonl"
            if (Test-Path $tp) {
                $ti = Get-Item $tp
                $contextPct = [math]::Round($ti.Length / $BYTES_PER_PERCENT, 1)
                $transcriptAgeMin = [int]($now - $ti.LastWriteTime).TotalMinutes
            }
        }

        $state = ''; $detail = ''; $action = 'none'
        if (-not (Test-Path $promptFile)) {
            $state = 'blocked-config'; $detail = "prompt file missing: Tools\otto\$id\NEXT_SESSION_PROMPT.md"
        } elseif ($alive) {
            switch ($dsState) {
                'session-running'    { $state = 'session-running'; $detail = "session $sessionId" }
                'between-sessions'   { $state = 'between-sessions'; $detail = 'driver up, next session starting shortly' }
                'handoff-retry-wait' { $state = 'handoff-retry-wait'; $detail = "last session did not rewrite its handoff; retry at $(Get-Prop $ds 'until')" }
                'failure-backoff'    { $state = 'failure-backoff'; $detail = "$(Get-Prop $ds 'consecutiveFailures') failed session(s) in a row; driver retries at $(Get-Prop $ds 'until')" }
                'usage-limit-wait'   { $state = 'usage-limit-wait'; $detail = "plan usage limit reported; driver retries at $(Get-Prop $ds 'until')" }
                'idle-queue'         { $state = 'idle-queue'; $detail = "approved queue exhausted since $(Get-Prop $ds 'since'); re-examined at $(Get-Prop $ds 'recheckAt') or on a prompt change / WAKE file" }
                'starting'           { $state = 'starting'; $detail = 'driver starting' }
                default              { $state = 'driver-up'; $detail = "driver alive, state file says '$dsState'" }
            }
            if ($globalStop -or $catStop) { $detail = "$detail; stop marker present, driver will exit after the current session" }
            if ($state -eq 'session-running' -and $pinned.Count -eq 0 -and $transcriptAgeMin -ne $null -and $transcriptAgeMin -ge 3) {
                $detail = "$detail; no claude process carries that session id right now (session transition)"
            }
            if ($state -eq 'session-running' -and $pinned.Count -gt 0 -and $transcriptAgeMin -ne $null -and $transcriptAgeMin -ge $QuietMinutes) {
                $heldByOther = @($locks | Where-Object { $_.holder -ne [string]$c.agent })
                $waitNote = if ($heldByOther.Count) { " (shared lock held by $(( $heldByOther | ForEach-Object { $_.holder + ':' + $_.lock }) -join ', ') - may be a legitimate lock wait or a long build)" } else { '' }
                $detail = "$detail; QUIET for $transcriptAgeMin min$waitNote - reported only, nothing is killed"
                $problems.Add("$id : session quiet for $transcriptAgeMin min (possible stall; evidence, not proof)")
            }
        } elseif ($globalStop -or $catStop) {
            if ($globalStop) { $state = 'stopped-global'; $detail = 'Tools\OTTO_STOP is present; nothing is launched' }
            else { $state = 'stopped-category'; $detail = "Tools\OTTO_STOP_$id is present; nothing is launched for this category" }
            # whatever ended the driver under a stop marker was the operator's doing: history, not a death
            if (-not $DryRun) {
                $b.pending = $null
                if ($ds -and $dsState -ne 'exited') { $b.ack = [string](Get-Prop $ds 'updated') }
            }
        } elseif (Test-Path $quarantineFile) {
            $q = Read-Json $quarantineFile
            $state = 'quarantined'; $detail = "isolated $(Get-Prop $q 'at'): $(Get-Prop $q 'reason'). Clear with: Tools\otto_ctl.ps1 unquarantine $id"
        } elseif ($orphans.Count -gt 0) {
            $state = 'orphan-session'; $detail = "no driver, but claude pid $(( $orphans | ForEach-Object { $_.ProcessId }) -join ',') still runs as --name $id; waiting for it to end rather than starting a second session"
            $problems.Add("$id : session running without a driver (pid $(( $orphans | ForEach-Object { $_.ProcessId }) -join ','))")
        } else {
            # The driver is gone and nothing forbids a launch. Was that a death or a normal exit?
            $stamp = [string](Get-Prop $ds 'updated')
            # a state file an operator has already acknowledged (unquarantine) is history, not news
            $acked = ($b.ack -and ($b.ack -eq $stamp))
            # 'no-prompt' is normal here: this branch is only reached when the prompt file exists again (S11)
            $normalExit = $acked -or (($dsState -eq 'exited') -and (@('stop-marker', 'category-stop-marker', 'max-cycles', 'operator-ended', 'interrupted', 'no-prompt') -contains [string](Get-Prop $ds 'exitReason')))
            $neverRan = ($null -eq $ds)
            $gaveUp = (-not $acked) -and ($dsState -eq 'exited') -and ([string](Get-Prop $ds 'exitReason') -eq 'repeated-session-failure')
            $configExit = $false
            $alreadyCounted = ($b.lastState -eq "dead:$stamp")
            if ($gaveUp) {
                if (-not $DryRun) {
                    Write-Atomic $quarantineFile (([ordered]@{ category = $id; at = $now.ToString('s'); reason = "driver gave up after repeated session failures (see Saved\otto_sessions\$id\CYCLES.md)"; by = 'supervisor' }) | ConvertTo-Json)
                    $inc = Save-Incident $id 'driver exited with repeated-session-failure' $ds
                    Add-History "QUARANTINED $id - its driver gave up after repeated session failures. Evidence: $inc"
                }
                $state = 'quarantined'; $detail = 'driver gave up after repeated session failures'
            } elseif ($configExit) {
                $state = 'blocked-config'; $detail = 'driver exited: prompt file was missing'
            } else {
                $died = $false; $why = ''
                if ($b.pending -and (($now - $b.pending).TotalSeconds -ge 20)) {
                    # launched, and twenty seconds later there is still no driver: it never came up, or died at once
                    $died = $true; $why = "launched $($b.pending.ToString('s')) but no driver is running"
                    $b.pending = $null
                } elseif (-not $b.pending -and -not $normalExit -and -not $neverRan -and -not $alreadyCounted) {
                    # a death: the state file still describes work in progress, but the driver is gone
                    $died = $true; $why = "driver gone while its state file said '$dsState' (updated $stamp)"
                }
                if ($died) {
                    $b.failures = @(@(@($b.failures) + $now) | Where-Object { ($now - $_).TotalMinutes -le $FailureWindowMinutes })
                    $b.lastState = "dead:$stamp"
                    if (-not $DryRun) {
                        $inc = Save-Incident $id $why $ds
                        Add-History "DRIVER DEAD $id - $why. Failure $(@($b.failures).Count) of $MaxFailures inside $FailureWindowMinutes min. Evidence: $inc"
                    }
                }
                $recent = @(@($b.failures) | Where-Object { ($now - $_).TotalMinutes -le $FailureWindowMinutes })
                $b.failures = $recent
                if ($recent.Count -ge $MaxFailures) {
                    if (-not $DryRun) {
                        Write-Atomic $quarantineFile (([ordered]@{ category = $id; at = $now.ToString('s'); reason = "driver died $($recent.Count) times inside $FailureWindowMinutes min"; by = 'supervisor' }) | ConvertTo-Json)
                        Add-History "QUARANTINED $id - driver died $($recent.Count) times inside $FailureWindowMinutes min. Other categories are unaffected."
                    }
                    $state = 'quarantined'; $detail = "driver died $($recent.Count) times inside $FailureWindowMinutes min"
                } else {
                    $wait = 0
                    if ($recent.Count -gt 0) { $wait = [int][math]::Min(900, $BackoffBaseSeconds * [math]::Pow(2, $recent.Count - 1)) }
                    $sinceDeath = if ($recent.Count -gt 0) { ($now - ($recent | Sort-Object | Select-Object -Last 1)).TotalSeconds } else { 1e9 }
                    if (($recent.Count -gt 0) -and ($sinceDeath -lt $wait)) {
                        $state = 'backoff-wait'; $detail = "driver died $($recent.Count) time(s); relaunch in $([int]($wait - $sinceDeath)) s"
                    } elseif ($b.pending) {
                        $state = 'starting'; $detail = 'launched a moment ago; waiting for the driver to report'
                    } elseif ($DryRun) {
                        $state = 'would-launch'; $detail = 'dry run: a driver would be launched now'
                    } elseif ((Test-Path $stopAll) -or (Test-Path (Join-Path $tools "OTTO_STOP_$id"))) {
                        # a marker that appeared while this pass was running
                        $state = $(if (Test-Path $stopAll) { 'stopped-global' } else { 'stopped-category' }); $detail = 'a stop marker appeared during this pass; nothing is launched'
                    } else {
                        $newPid = Start-Driver $id
                        $b.lastLaunch = $now; $b.launches = [int]$b.launches + 1
                        if ($newPid) {
                            $b.pending = $now
                            $state = 'launched'; $detail = "driver launched, pid $newPid"; $action = "launched pid $newPid"
                            Add-History "LAUNCHED $id driver (pid $newPid)$(if ($recent.Count) { ' after ' + $recent.Count + ' recent death(s)' } else { '' })"
                        } else {
                            $b.failures = @(@(@($b.failures) + $now))
                            $state = 'launch-failed'; $detail = 'the launch call itself failed; see supervisor.log'
                            Add-History "LAUNCH FAILED $id"
                        }
                    }
                }
            }
        }
        if (-not $alive -and $orphans.Count -gt 0 -and $state -ne 'orphan-session') {
            $opids = ($orphans | ForEach-Object { $_.ProcessId }) -join ','
            $detail = "$detail; a session is STILL RUNNING without a driver (claude pid $opids). End it with: Tools\otto_ctl.ps1 off -Now"
            $problems.Add("$id : session running without a driver (pid $opids)")
        }
        if ($alive -and ($dsState -eq 'usage-limit-wait') -and ([int](Get-Prop $ds 'consecutiveUsageLimits') -ge 8)) {
            $problems.Add("$id : the usage limit has been reported $([int](Get-Prop $ds 'consecutiveUsageLimits')) times in a row. If the plan is not out of usage, read the last log: it may be another error.")
        }
        if ($alive) { $b.pending = $null; if ($b.lastState -like 'dead:*') { $b.lastState = '' } }

        # what the category is working on and what it says about itself, straight from its own handoff file
        $directive = ''; $stands = @()
        if (Test-Path $promptFile) {
            $pt = Get-Content $promptFile -Raw
            $next = @(Get-Section $pt '^=== WHAT TO BUILD NEXT' 3)
            $directive = [string](@($next | Where-Object { "$_".Trim() }) | Select-Object -First 1)
            if ($directive.Length -gt 300) { $directive = $directive.Substring(0, 300) + ' ...' }
            $sec = @(Get-Section $pt '^=== WHERE THINGS STAND' 14)
            $stands = @($sec | Where-Object { "$_".Trim() } | ForEach-Object { "$_" })
        }
        $idleInfo = Read-Json (Join-Path $dir 'QUEUE_IDLE.json')
        $cyc = @(); $cf = Join-Path $dir 'CYCLES.md'
        if (Test-Path $cf) { $cyc = @(Get-Content $cf -Tail 3 | ForEach-Object { $_.ToString() }) }
        $lastCommit = ''
        try {
            $specs = @($c.owns | ForEach-Object { ":(glob)$_" })
            $lastCommit = [string](& git -C $Root --no-optional-locks log -1 --format='%h %ci %s' -- $specs 2>$null)
            if ($lastCommit.Length -gt 170) { $lastCommit = $lastCommit.Substring(0, 170) + ' ...' }
        } catch { }
        $guardDenials = 0; $gf = Join-Path $dir 'GUARD.md'
        if (Test-Path $gf) { $guardDenials = @(Get-Content $gf | Where-Object { $_ -like '- *' }).Count }
        $sub = Read-Json (Join-Path $dir 'subagents.json')
        $subActive = 0; $subTotal = 0
        if ($sub) { $a = Get-Prop $sub 'active'; if ($a) { $subActive = @($a.PSObject.Properties).Count }; $subTotal = [int](Get-Prop $sub 'started') }

        if ($b.lastState -notlike 'dead:*') {
            $prev = [string]$b['shown']
            if ($prev -ne $state) { if ($prev -and -not $DryRun) { Add-History "STATE $id : $prev -> $state" }; $b['shown'] = $state }
        }
        $workers += [ordered]@{
            id = $id; label = [string]$c.label; agent = [string]$c.agent
            state = $state; detail = $detail; action = $action
            driverAlive = $alive; driverPid = $driverPid; driverState = $dsState
            sessionId = $sessionId; sessionProcessIds = @($pinned | ForEach-Object { $_.ProcessId })
            contextPct = $contextPct; transcriptQuietMinutes = $transcriptAgeMin
            cycle = (Get-Prop $ds 'cycle'); lastSession = (Get-Prop $ds 'lastSession')
            recentDriverDeaths = @(@($b.failures)).Count; launches = $b.launches
            directive = $directive; whereThingsStand = $stands
            idle = $idleInfo; lastCycles = $cyc; lastCommitInOwnedPaths = $lastCommit
            guardDenials = $guardDenials; subagentsActive = $subActive; subagentsStarted = $subTotal
            stopMarker = $(if ($globalStop) { 'global' } elseif ($catStop) { 'category' } else { '' })
        }
    }
    if (-not $DryRun) { Save-Book }

    $head = ''
    try { $head = [string](& git -C $Root --no-optional-locks log -1 --format='%h %ci %s' 2>$null) } catch { }
    if ($head.Length -gt 170) { $head = $head.Substring(0, 170) + ' ...' }

    # FOR THE DIRECTOR: the open items, by their own identifiers, from BACKLOG.md
    $forDirector = @()
    $bl = Join-Path $Root 'BACKLOG.md'
    if (Test-Path $bl) {
        $in = $false
        foreach ($l in (Get-Content $bl -Encoding UTF8)) {
            if ($l -match '^## .*FOR THE DIRECTOR') { $in = $true; continue }
            if ($in -and $l -match '^## ') { break }
            if (-not $in) { continue }
            if ($l -match '^\*\*(MC\d+[a-z]?|R\d+[a-z]?(-update)?)[\.:]' -or $l -match '^(MC\d+[a-z]?|R\d+[a-z]?)\. ' -or $l -match '^\s{0,3}(\d{1,2})\. \*\*') {
                $t = $l.ToString().Trim(); if ($t.Length -gt 190) { $t = $t.Substring(0, 190) + ' ...' }
                $forDirector += "$t"
            }
        }
    }

    $mode = if ($DryRun) { 'dry-run' } elseif ($Once) { 'single pass' } else { 'running' }
    $status = [ordered]@{
        at = $now.ToString('s'); supervisorPid = $PID; mode = $mode; intervalSeconds = $IntervalSeconds
        root = $Root; globalStop = $globalStop; head = $head
        problems = @($problems); locks = @($locks); checkouts = @($claims)
        workers = @($workers); forTheDirector = @($forDirector); switch = $swNew
    }
    return $status
}

function Format-Digest($s) {
    $o = New-Object System.Collections.Generic.List[string]
    $o.Add('# Otto orchestrator status')
    $o.Add('')
    $o.Add("Written $($s.at) by Tools\otto_supervisor.ps1 (pid $($s.supervisorPid), $($s.mode), every $($s.intervalSeconds) s). It is rewritten when anything changes and at least every $HeartbeatMinutes min. If this time is more than 5 minutes old the supervisor is not running.")
    $o.Add('')
    if ($s.globalStop) { $o.Add('**THE MACHINE IS OFF.** `Tools\OTTO_STOP` is present. No worker is launched while it exists. Turn on with `Tools\otto_ctl.ps1 on`.') }
    else { $o.Add('**THE MACHINE IS ON.** No global stop marker. Turn off with `Tools\otto_ctl.ps1 off`.') }
    $o.Add('')
    $o.Add("Latest commit: $($s.head)")
    $o.Add('')
    if (@($s.problems).Count) { $o.Add('## Needs attention'); $o.Add(''); foreach ($p in $s.problems) { $o.Add("- $p") }; $o.Add('') }
    $o.Add('## Categories')
    $o.Add('')
    $o.Add('| Category | State | Context | Cycle | Driver deaths (30 min) | Subagents | Guard refusals |')
    $o.Add('|---|---|---|---|---|---|---|')
    foreach ($w in $s.workers) {
        $ctx = if ($w.contextPct -ne $null -and $w.driverAlive) { "$($w.contextPct)%" } else { '-' }
        $o.Add("| $($w.id) | $($w.state) | $ctx | $($w.cycle) | $($w.recentDriverDeaths) | $($w.subagentsActive) active / $($w.subagentsStarted) started | $($w.guardDenials) |")
    }
    $o.Add('')
    foreach ($w in $s.workers) {
        $o.Add("### $($w.id) ($($w.agent))")
        $o.Add('')
        $o.Add("- State: **$($w.state)**. $($w.detail)")
        if ($w.directive) { $o.Add("- Current directive (its own handoff file, WHAT TO BUILD NEXT): $($w.directive)") }
        if ($w.lastCommitInOwnedPaths) { $o.Add("- Latest commit touching its owned paths: $($w.lastCommitInOwnedPaths)") }
        if ($w.lastSession) { $o.Add("- Last finished session: cycle $($w.lastSession.cycle), exit $($w.lastSession.exitCode), $($w.lastSession.minutes) min, handoff rewritten: $($w.lastSession.handoffRewritten), log $($w.lastSession.log)") }
        if (@($w.lastCycles).Count) { $o.Add('- Recent cycles:'); foreach ($c in $w.lastCycles) { $o.Add("    $c") } }
        if ($w.idle) { $o.Add("- Idle declaration on file: $(@($w.idle.examined).Count) item(s) examined; waiting on: $((@($w.idle.waiting_on) -join '; '))") }
        if (@($w.whereThingsStand).Count) { $o.Add('- Where things stand, in its own words:'); foreach ($l in $w.whereThingsStand) { $o.Add("    $l") } }
        $o.Add('')
    }
    $o.Add('## Shared resources')
    $o.Add('')
    if (@($s.locks).Count) { foreach ($l in $s.locks) { $o.Add("- lock **$($l.lock)** held by $($l.holder) for $($l.ageMinutes) min: $($l.why)") } } else { $o.Add('- no global lock is held (editor, build, git are free)') }
    if (@($s.checkouts).Count) { foreach ($c in $s.checkouts) { $o.Add("- checkout $($c.path) held by $($c.holder) for $($c.ageMinutes) min") } } else { $o.Add('- no path is checked out') }
    $o.Add('')
    $o.Add('## FOR THE DIRECTOR (open identifiers in BACKLOG.md)')
    $o.Add('')
    if (@($s.forTheDirector).Count) { foreach ($f in $s.forTheDirector) { $o.Add("- $f") } } else { $o.Add('- none found') }
    $o.Add('')
    if (Test-Path $notesFile) {
        $o.Add('## Orchestrator notes')
        $o.Add('')
        foreach ($l in (Get-Content $notesFile -Encoding UTF8)) { $o.Add($l) }
        $o.Add('')
    }
    $o.Add('## Where to look, how to stop')
    $o.Add('')
    $o.Add('- Live: http://127.0.0.1:4719. The home page opens with the machine; the Otto tab shows who is doing what. Feed per category: `Saved\otto_sessions\<id>\LIVE.md`.')
    $o.Add('- History: `Saved\otto_orchestrator\history\`. Dead-driver evidence: `Saved\otto_orchestrator\incidents\`.')
    $o.Add('- Stop everything: `powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 off` (or create `Tools\OTTO_STOP`).')
    $o.Add('- Stop one category: `Tools\otto_ctl.ps1 off -Category <id>`. Full procedures: VIBE_CODEX.md sec62.')
    return ($o -join "`n") + "`n"
}

$lastDigestKey = ''
$lastWrite = [datetime]::MinValue
$lastSnapshot = [datetime]::MinValue
if (-not $Once) { Add-History "SUPERVISOR STARTED pid $PID (interval $IntervalSeconds s, stop marker present: $(Test-Path $stopAll))" }
$lastStopSeen = Test-Path $stopAll
# Keep-awake: while the machine is ON, tell Windows not to sleep (ES_CONTINUOUS|ES_SYSTEM_REQUIRED). Process-scoped, not a
# system setting: it ends when this supervisor exits, and is released while the stop marker is present. Re-asserted each pass.
$keepAwake = $null
if (-not $Once -and -not $DryRun) { try { Add-Type -Namespace Otto -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);' -ErrorAction Stop; $keepAwake = $true } catch { } }
try {
    while ($true) {
        if ($keepAwake) { try { [void][Otto.Power]::SetThreadExecutionState($(if (Test-Path $stopAll) { 0x80000000 } else { 0x80000001 })) } catch { } }
        if (-not $Once -and (Test-Path $stopSupervisor)) { Add-History 'SUPERVISOR STOPPING - Tools\OTTO_SUPERVISOR_STOP is present'; break }
        $stopNow = Test-Path $stopAll
        if ($stopNow -ne $lastStopSeen) {
            if (-not $DryRun) { Add-History $(if ($stopNow) { 'STOP MARKER APPEARED - Tools\OTTO_STOP. Nothing will be launched.' } else { 'STOP MARKER REMOVED - Tools\OTTO_STOP is gone. Missing drivers will be launched.' }) }
            $lastStopSeen = $stopNow
        }
        $s = Invoke-Pass
        $notesAt = if (Test-Path $notesFile) { (Get-Item $notesFile).LastWriteTime.Ticks } else { 0 }
        $key = (@($s.workers | ForEach-Object { $_.id + '=' + $_.state }) -join ';') + "|stop=$($s.globalStop)|problems=$(@($s.problems) -join '~')|locks=$(@($s.locks | ForEach-Object { $_.lock + ':' + $_.holder }) -join ',')|head=$($s.head)|cd=$(@($s.forTheDirector).Count)|notes=$notesAt"
        $changed = ($key -ne $lastDigestKey)
        if (-not $DryRun -or $Once) {
            Write-Atomic $statusJson ($s | ConvertTo-Json -Depth 8)
            if ($changed -or ((Get-Date) - $lastWrite).TotalMinutes -ge $HeartbeatMinutes -or $Once) {
                $digest = Format-Digest $s
                Write-Atomic $digestFile $digest
                $lastWrite = Get-Date
                if (($changed -and ((Get-Date) - $lastSnapshot).TotalMinutes -ge 10) -or ((Get-Date) - $lastSnapshot).TotalMinutes -ge 60) {
                    Write-Atomic (Join-Path $orch ("history\" + (Get-Date -Format 'yyyy-MM-dd_HHmm') + '_digest.md')) $digest
                    $lastSnapshot = Get-Date
                }
            }
        }
        $lastDigestKey = $key
        if ($Once) { break }
        Start-Sleep -Seconds $IntervalSeconds
    }
} finally {
    if (-not $Once) { Add-History "SUPERVISOR EXITED pid $PID" }
    if ($mutex) { if ($holding) { try { $mutex.ReleaseMutex() } catch { } }; $mutex.Dispose() }
}
