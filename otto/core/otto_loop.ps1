<#
otto_loop.ps1 - run Otto sessions back to back: work to ~80% context, verify to ~95%, hand off, repeat.
2026-09-24. Parallel workers added 2026-09-28 (VIBE_CODEX.md sec61). Supervised operation added 2026-09-28
(VIBE_CODEX.md sec62): single-instance guard, driver_state.json, bounded failure backoff, idle queues.

Each cycle starts a HEADLESS Claude Code session (claude -p) from its prompt file. The session's Stop hook
(Tools/otto_stop_hook.py, registered in .claude/settings.json) refuses to let the turn end below 80% of the
context window, and between 80 and 95% refuses until the session has rewritten the handoff file. When the session
finally exits, this loop starts the next one from the rewritten file.

    powershell -ExecutionPolicy Bypass -File Tools\otto_loop.ps1                       # the single/default loop
    powershell -ExecutionPolicy Bypass -File Tools\otto_loop.ps1 -MaxCycles 3
    powershell -ExecutionPolicy Bypass -File Tools\otto_loop.ps1 -Category features       # one of several parallel workers
    powershell -ExecutionPolicy Bypass -File Tools\otto_mc.ps1                          # the terminal dashboard, any time
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 status                  # the supervised operation (sec62)

PARALLEL WORKERS: pass -Category <id> (must match an id in Tools/otto_categories.json) to run this as one of
several concurrent workers, each with its OWN prompt file (Tools/otto/<id>/NEXT_SESSION_PROMPT.md), own log
directory (Saved/otto_sessions/<id>/), own hook state, and own generated session id per cycle (so the live
tailer can watch the exact right transcript even with several workers writing into the same project transcript
directory at once - see otto_live.py --session-id). Every worker's own prompt file is the ONE place that must
tell it: check out its paths in .otto_locks before writing, take the 'git' lock before any add/commit, and never
touch another category's files even if idle. Without -Category this runs exactly as the original single loop did,
using the shared Tools/NEXT_SESSION_PROMPT.md and Saved/otto_sessions/ root - fully backward compatible.

Stop ONE worker: create Tools\OTTO_STOP_<category> (or Ctrl+C that window). Stop EVERY worker at once: create
Tools\OTTO_STOP (checked by all workers regardless of category). Every session's full output goes to
<outDir>\<stamp>.log; a one-line summary per cycle to <outDir>\CYCLES.md. A single loop instance never runs two
sessions at once; several loop INSTANCES (one per category) do run concurrently, by design.

SUPERVISED OPERATION (sec62). This driver owns its own category's normal session lifecycle and nothing else:
  - ONE driver per category, enforced by a named mutex. A second launch of the same category exits with code 3
    before it touches anything, whoever started it (a person, the supervisor, the logon task).
  - <outDir>\driver_state.json records what the driver is doing right now (starting / session-running /
    between-sessions / handoff-retry-wait / failure-backoff / usage-limit-wait / idle-queue / exited) with the
    pinned session id, the cumulative cycle number and the last exit. Tools\otto_supervisor.ps1 and Mission
    Control read it; nothing else writes it.
  - A session that fails fast is retried with a growing wait (5, 10, 20, 40, 60 min). After -MaxSessionFailures
    consecutive failures the driver exits with code 5 and the supervisor quarantines the category, so one broken
    category cannot restart forever or drag the others down. A usage-limit message is a wait, not a failure.
  - A session that declares its approved queue exhausted (Saved\otto_sessions\<id>\QUEUE_IDLE.json, see the
    worker prompt) puts the driver into idle-queue: no Claude process runs until the prompt file changes, a
    Tools\otto\<id>\WAKE file appears, or -IdleRecheckHours pass. An empty queue is a valid state.
  - Every wait watches the stop markers, so a stop never has to wait out a sleep.
  - "Rewritten" means the words changed. The driver records the handoff's SHA-256 before each session
    (Saved\otto_orchestrator\handoff\<id>.sha256); a handoff that was only touched is not a handoff.
  - UNDER SUPERVISION, Ctrl+C and -MaxCycles end this driver and nothing more: the supervisor sees a category with
    no driver and no stop marker, and starts one. To stop a category, use Tools\otto_ctl.ps1 off -Category <id>.
Exit codes: 0 stopped normally, 3 duplicate driver, 4 configuration error, 5 repeated session failure,
6 an error in the driver itself.
#>
param(
    [int]$MaxCycles = 0,
    [int]$PauseSeconds = 20,
    [switch]$NoMissionControl,    # by default the loop opens Tools\otto_mc.ps1 in its own window
    [string]$Category = '',       # empty = the original single/default loop; otherwise an id from otto_categories.json
    [int]$MaxSessionFailures = 5, # consecutive failed sessions before the driver gives up (exit 5)
    [int]$IdleRecheckHours = 6,   # an idle queue is re-examined at most this often without an explicit wake
    [string]$ClaudeCommand = 'claude',  # tests substitute a stub here; production never passes it
    [int]$FailureBaseMinutes = 5        # first failure wait; doubles each time, capped at 60. Tests pass 0.
)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
# --- configuration check: a category that is not in the registry would run invisibly to every dashboard ---------
if ($Category) {
    $known = @()
    try { $known = @((Get-Content (Join-Path $root 'Tools\otto_categories.json') -Raw | ConvertFrom-Json).categories | ForEach-Object { [string]$_.id }) } catch { }
    if ($known -notcontains $Category) {
        Write-Host "'$Category' is not an id in Tools\otto_categories.json (known: $($known -join ', ')) - not starting."
        exit 4
    }
    # the registry's own spelling: -contains ignores case, a mutex name does not
    $Category = [string](@($known | Where-Object { $_ -eq $Category })[0])
}
if ($Category) {
    $prompt = Join-Path $root "Tools\otto\$Category\NEXT_SESSION_PROMPT.md"
    $outDir = Join-Path $root "Saved\otto_sessions\$Category"
    $categoryStopFile = Join-Path $root "Tools\OTTO_STOP_$Category"
    $wakeFile = Join-Path $root "Tools\otto\$Category\WAKE"
} else {
    $prompt = Join-Path $root 'Tools\NEXT_SESSION_PROMPT.md'
    $outDir = Join-Path $root 'Saved\otto_sessions'
    $categoryStopFile = $null
    $wakeFile = Join-Path $root 'Tools\OTTO_WAKE'
}
$stopFile = Join-Path $root 'Tools\OTTO_STOP'
$workerName = if ($Category) { $Category } else { 'default' }

# --- single instance: one driver per category, atomically, no matter who launches it ---------------------------
$md5 = [System.Security.Cryptography.MD5]::Create()
$rootHash = ([System.BitConverter]::ToString($md5.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))) -replace '-', '').Substring(0, 8)
$mutexName = "Global\OTTO-Driver-$rootHash-$workerName"
$mutex = New-Object System.Threading.Mutex($false, $mutexName)
$haveMutex = $false
try { $haveMutex = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $haveMutex = $true }
if (-not $haveMutex) {
    Write-Host "A driver for '$workerName' is already running (mutex $mutexName) - this one exits without starting anything."
    exit 3
}

New-Item -ItemType Directory -Force $outDir | Out-Null
$stateFile = Join-Path $outDir 'driver_state.json'
$idleFile = Join-Path $outDir 'QUEUE_IDLE.json'
$cyclesFile = Join-Path $outDir 'CYCLES.md'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$driverStarted = Get-Date
$script:last = $null      # the last finished session, carried in every state write

function Write-DriverState([string]$state, [hashtable]$extra) {
    $o = [ordered]@{
        category      = $workerName
        state         = $state
        pid           = $PID
        driverStarted = $driverStarted.ToString('s')
        updated       = (Get-Date).ToString('s')
        lastSession   = $script:last
    }
    if ($extra) { foreach ($k in $extra.Keys) { $o[$k] = $extra[$k] } }
    $tmp = "$stateFile.$PID.tmp"
    try { [System.IO.File]::WriteAllText($tmp, ($o | ConvertTo-Json -Depth 6), $utf8) } catch { return }
    $tries = if ($state -eq 'exited') { 50 } else { 10 }      # the last word matters most
    for ($i = 0; $i -lt $tries; $i++) {
        try {
            if ([System.IO.File]::Exists($stateFile)) { [System.IO.File]::Replace($tmp, $stateFile, [NullString]::Value) } else { [System.IO.File]::Move($tmp, $stateFile) }
            return
        } catch { Start-Sleep -Milliseconds 100 }
    }
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}
# The declaration the worker prompt describes, held to the same test the stop hook applies.
function Test-IdleDeclaration([datetime]$since) {
    if (-not (Test-Path $idleFile)) { return $false }
    if ((Get-Item $idleFile).LastWriteTime -le $since) { return $false }
    try {
        $raw = [System.IO.File]::ReadAllBytes($idleFile)
        $text = if ($raw.Length -ge 2 -and (($raw[0] -eq 0xFF -and $raw[1] -eq 0xFE) -or ($raw[0] -eq 0xFE -and $raw[1] -eq 0xFF))) { [System.Text.Encoding]::Unicode.GetString($raw) } else { (New-Object System.Text.UTF8Encoding($false)).GetString($raw) }
        $ex = @(($text.TrimStart([char]0xFEFF) | ConvertFrom-Json).examined)
        if ($ex.Count -lt 1) { return $false }
        foreach ($e in $ex) {
            if (-not ($e.item -is [string]) -or "$($e.item)".Trim().Length -lt 3) { return $false }
            if (-not ($e.why_not_actionable -is [string]) -or "$($e.why_not_actionable)".Trim().Length -lt 12) { return $false }
        }
        return $true
    } catch { return $false }
}
function Get-StopReason {
    if (Test-Path $stopFile) { return 'stop-marker' }
    if ($categoryStopFile -and (Test-Path $categoryStopFile)) { return 'category-stop-marker' }
    return $null
}
# Sleep in short steps so a stop marker (or a wake) never has to wait out the whole pause.
# Returns 'stop' when a marker appeared, 'wake' when $wakeTest said so, 'elapsed' otherwise.
function Wait-Watching([int]$seconds, [scriptblock]$wakeTest) {
    $until = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $until) {
        if (Get-StopReason) { return 'stop' }
        if ($wakeTest -and (& $wakeTest)) { return 'wake' }
        Start-Sleep -Seconds ([math]::Min(5, [math]::Max(1, $seconds)))
    }
    return 'elapsed'
}
function Get-CumulativeCycles {
    if (-not (Test-Path $cyclesFile)) { return 0 }
    return @(Get-Content $cyclesFile -ErrorAction SilentlyContinue | Where-Object { $_ -match '- \d{4}-\d{2}-\d{2}_\d{4}' }).Count
}

$cycles = 0
$failures = 0
$usageStreak = 0
$exitReason = 'unknown'
$exitCode = 0
$env:OTTO_LOOP = '1'    # the Stop hook only enforces inside this loop
# A value left in the user or machine environment (setx) must not reach a session: HOOK_OFF switches the stop hook
# off and GUARD_ROOT points the guard at another tree, where it finds no registry and fails open.
foreach ($n in 'OTTO_HOOK_OFF', 'OTTO_GUARD_ROOT') { Remove-Item "env:$n" -ErrorAction SilentlyContinue }
if ($Category) { $env:OTTO_CATEGORY = $Category }
# Delegation is one level deep: a worker's subagent never gets an Agent tool of its own (sec62.5). The guard hook
# refuses nested delegation as well; this makes the runtime withhold the tool in the first place.
$env:CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH = '1'
if (-not $NoMissionControl) {
    # MISSION CONTROL: a BBS-style dashboard (context bar, phase, locks, git, the live feed) in its own window.
    # One dashboard process is enough regardless of how many category workers are running (it reads Saved/ files).
    $mc = Join-Path $root 'Tools\otto_mc.ps1'
    $already = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'otto_mc' }
    if (-not $already) { Start-Process powershell.exe -ArgumentList @('-NoExit', '-ExecutionPolicy', 'Bypass', '-File', $mc) }
}
Set-Location $root
Write-DriverState 'starting' @{}
try {
    while ($true) {
        $stop = Get-StopReason
        if ($stop) { Write-Host "$stop present - not starting a session for '$workerName'."; $exitReason = $stop; break }
        if (-not (Test-Path $prompt)) { Write-Host "no $prompt - nothing to run."; $exitReason = 'no-prompt'; $exitCode = 4; break }
        if ($MaxCycles -gt 0 -and $cycles -ge $MaxCycles) { Write-Host "MaxCycles reached."; $exitReason = 'max-cycles'; break }
        $cycles++
        $cycleNo = (Get-CumulativeCycles) + 1      # cumulative across driver restarts, so the number keeps meaning something
        $stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
        $log = Join-Path $outDir "$stamp.log"
        if (Test-Path $log) { $stamp = Get-Date -Format 'yyyy-MM-dd_HHmmss'; $log = Join-Path $outDir "$stamp.log" }
        $before = (Get-Item $prompt).LastWriteTime
        # The words, not only the time: a handoff that was touched and not rewritten is not a handoff (the stop hook
        # reads this baseline too).
        $beforeHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $prompt).Hash
        try {
            $baseDir = Join-Path $root 'Saved\otto_orchestrator\handoff'
            New-Item -ItemType Directory -Force $baseDir | Out-Null
            [System.IO.File]::WriteAllText((Join-Path $baseDir "$workerName.sha256"), $beforeHash, $utf8)
        } catch { }
        $label = if ($Category) { "cycle $cycleNo [$Category]" } else { "cycle $cycleNo" }
        Write-Host "=== Otto $label  $stamp  (log: $log) ==="
        $text = Get-Content $prompt -Raw
        $started = Get-Date
        # -p: headless; the Stop hook does the pacing. Permissions are bypassed on purpose: this is the DIRECTOR's own machine
        # and the sessions build/commit/run the game exactly as the interactive ones do.
        # --session-id: pin a UUID we chose BEFORE launch, so the live tailer can watch that exact transcript file even
        # with several workers writing into the same project transcript directory at once (VIBE_CODEX.md sec61) -
        # "the newest .jsonl" is ambiguous the instant two workers start close together.
        $sessionId = [guid]::NewGuid().ToString()
        # --name: a REAL claude CLI flag (unlike -Category, which is a PowerShell-only param invisible on the child
        # claude.exe's own command line) - this is how Mission Control's otto.ts tells one worker's claude -p
        # process apart from another's when it lists processes. Always set, even for the un-categorized default loop
        # ("default"), so attribution never has to guess by absence.
        $live = Join-Path $outDir 'LIVE.md'
        Add-Content -Path $live -Value "`n===== $label  $stamp  session $sessionId =====" -Encoding utf8
        $tdir = Join-Path $env:USERPROFILE ('.claude\projects\' + ($root -replace '[:\\ ]', '-').Replace('_', '-'))
        $tailer = $null
        try { $tailer = Start-Process -FilePath python -ArgumentList @((Join-Path $root 'Tools\otto_live.py'), '--tail', $tdir, $live, '--session-id', $sessionId) -PassThru -WindowStyle Hidden -ErrorAction Stop } catch { Write-Host "live tailer not started: $($_.Exception.Message) - the session runs without it." }
        Write-DriverState 'session-running' @{ cycle = $cycleNo; cycleThisDriver = $cycles; sessionId = $sessionId; sessionStarted = $started.ToString('s'); transcript = (Join-Path $tdir "$sessionId.jsonl"); log = $log }
        $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
        $code = 127
        try {
            $text | & $ClaudeCommand -p --session-id $sessionId --name $workerName --dangerously-skip-permissions --output-format text 2>&1 | Tee-Object -FilePath $log | Out-Null
            $code = $LASTEXITCODE
        } catch {
            Write-Host "could not run '$ClaudeCommand': $($_.Exception.Message)"
            try { Add-Content -Path $log -Value "driver: could not run '$ClaudeCommand': $($_.Exception.Message)" -Encoding utf8 } catch { }
        }
        Start-Sleep -Seconds ([math]::Min(5, [math]::Max(1, $PauseSeconds)))
        if ($tailer -and -not $tailer.HasExited) { Stop-Process -Id $tailer.Id -Force -ErrorAction SilentlyContinue }
        $after = (Get-Item $prompt).LastWriteTime
        $rewritten = ($after -gt $before) -and ((Get-FileHash -Algorithm SHA256 -LiteralPath $prompt).Hash -ne $beforeHash)
        $handoff = if ($rewritten) { 'handoff rewritten' } else { 'HANDOFF NOT REWRITTEN' }
        $ended = Get-Date
        $mins = [int]($ended - $started).TotalMinutes
        $secs = [int]($ended - $started).TotalSeconds
        $idle = $rewritten -and ($code -eq 0) -and (Test-IdleDeclaration $started)
        $logText = ''
        try { if (Test-Path $log) { $logText = [string](Get-Content $log -Raw -ErrorAction SilentlyContinue) } } catch { }
        if ($logText.Length -gt 20000) { $logText = $logText.Substring($logText.Length - 20000) }
        $limitText = if ($logText.Length -gt 2000) { $logText.Substring($logText.Length - 2000) } else { $logText }
        $usageLimit = (-not $rewritten) -and ($secs -lt 300) -and ($limitText -match '(?i)usage limit|hit your (\w+[ -]){0,2}limit|limit will reset|(5-hour|hour|session|weekly|daily) limit reached|limit reached\W{0,5}resets|limit\W{0,5}resets \d')
        $failed = (-not $usageLimit) -and (-not $idle) -and (($code -ne 0) -or (($secs -lt 120) -and (-not $rewritten)))
        $note = if ($idle) { '  QUEUE IDLE declared' } elseif ($usageLimit) { '  USAGE LIMIT' } elseif ($failed) { '  FAILED' } else { '' }
        $line = "- $stamp  $label  exit $code  $mins min  $handoff$note"
        Add-Content -Path $cyclesFile -Value $line -Encoding utf8
        Write-Host $line
        try {   # cost accounting: one CSV row per finished session; it must never block or fail the loop
            $costPy = Join-Path $root 'Tools\otto_cost.py'
            $trFile = Join-Path $tdir "$sessionId.jsonl"
            $costCat = if ($Category) { $Category } else { 'default' }
            if ((Test-Path $costPy) -and (Test-Path $trFile)) { & python $costPy --transcript $trFile --category $costCat --session $sessionId --csv (Join-Path $root 'Saved\otto_cost.csv') | Out-Null }
        } catch { }
        $script:last = [ordered]@{ cycle = $cycleNo; sessionId = $sessionId; started = $started.ToString('s'); ended = $ended.ToString('s'); exitCode = $code; minutes = $mins; handoffRewritten = $rewritten; idleDeclared = $idle; usageLimit = $usageLimit; failed = $failed; log = $log }

        if ($usageLimit) {
            # Every category hits the same plan limit together. That is a wait, not a broken category.
            $usageStreak++
            $waitMin = if ($usageStreak -gt 6) { 60 } else { 30 }
            # The limit message names its reset ("resets 4:40am"): sleep until then (plus a per-category stagger so the
            # lanes do not all hit the wall together) instead of retrying every 30 min against a closed window.
            if ($limitText -match '(?i)resets\s+(\d{1,2})(?::(\d{2}))?\s*([ap])m') {
                $h = [int]$Matches[1] % 12; if ($Matches[3].ToLower() -eq 'p') { $h += 12 }
                $m = if ($Matches[2]) { [int]$Matches[2] } else { 0 }
                $resetAt = (Get-Date).Date.AddHours($h).AddMinutes($m)
                if ($resetAt -le (Get-Date)) { $resetAt = $resetAt.AddDays(1) }
                $stagger = 1 + ([math]::Abs(([string]$Category).GetHashCode()) % 9)
                $untilMin = [math]::Ceiling(($resetAt.AddMinutes($stagger) - (Get-Date)).TotalMinutes)
                if ($untilMin -ge 1 -and $untilMin -le 480) { $waitMin = $untilMin }
            }
            Write-Host "Usage limit reported ($usageStreak in a row); waiting $waitMin min before the next attempt."
            Write-DriverState 'usage-limit-wait' @{ until = (Get-Date).AddMinutes($waitMin).ToString('s'); consecutiveUsageLimits = $usageStreak }
            Wait-Watching ($waitMin * 60) $null | Out-Null
            continue
        }
        $usageStreak = 0
        if ($failed) {
            $failures++
            if ($failures -ge $MaxSessionFailures) {
                Write-Host "$failures sessions in a row failed - this driver stops so the category can be looked at (the supervisor quarantines it)."
                $exitReason = 'repeated-session-failure'; $exitCode = 5; break
            }
            $waitMin = [math]::Min(60, $FailureBaseMinutes * [math]::Pow(2, $failures - 1))
            Write-Host "Session failed (exit $code after $secs s); attempt $failures of $MaxSessionFailures; waiting $waitMin min."
            Write-DriverState 'failure-backoff' @{ consecutiveFailures = $failures; until = (Get-Date).AddMinutes($waitMin).ToString('s') }
            Wait-Watching ([int]($waitMin * 60)) $null | Out-Null
            continue
        }
        $failures = 0
        if ($idle) {
            # The session examined its queue and found nothing it is allowed to do. Nothing runs until something changes.
            $promptAtExit = (Get-Item $prompt).LastWriteTime
            $recheckAt = (Get-Date).AddHours($IdleRecheckHours)
            Write-Host "Approved queue declared exhausted; idle until the prompt changes, $wakeFile appears, or $($recheckAt.ToString('s'))."
            Write-DriverState 'idle-queue' @{ since = (Get-Date).ToString('s'); recheckAt = $recheckAt.ToString('s'); idleFile = $idleFile; wakeFile = $wakeFile }
            $r = Wait-Watching ([int]($IdleRecheckHours * 3600)) { (Test-Path $wakeFile) -or ((Get-Item $prompt -ErrorAction SilentlyContinue).LastWriteTime -gt $promptAtExit) }
            if (Test-Path $wakeFile) { Remove-Item $wakeFile -Force -ErrorAction SilentlyContinue }
            try { Move-Item -Force $idleFile (Join-Path $outDir ("QUEUE_IDLE_$stamp.json")) } catch { }
            Write-Host "Idle ended ($r)."
            continue
        }
        if (-not $rewritten) {
            Write-Host "The session ended without rewriting the handoff; pausing 5 min before retrying with the same prompt."
            Write-DriverState 'handoff-retry-wait' @{ until = (Get-Date).AddMinutes(5).ToString('s') }
            Wait-Watching 300 $null | Out-Null
        } else {
            Write-DriverState 'between-sessions' @{ until = (Get-Date).AddSeconds($PauseSeconds).ToString('s') }
            Wait-Watching $PauseSeconds $null | Out-Null
        }
    }
} catch {
    $exitReason = 'driver-error'; $exitCode = 6
    Write-Host "driver error: $($_.Exception.Message)"
    try { Add-Content -Path (Join-Path $outDir 'driver_errors.log') -Value "$((Get-Date).ToString('s'))  $($_.Exception.Message)  $($_.ScriptStackTrace)" -Encoding utf8 } catch { }
} finally {
    # Reached on a normal stop and on Ctrl+C. A hard kill never gets here: the state file then still says what the
    # driver was doing while the mutex is gone, which is exactly how the supervisor recognises a crash.
    if ($exitReason -eq 'unknown') { $exitReason = 'interrupted' }       # Ctrl+C: someone at the keyboard, not a crash
    Write-DriverState 'exited' @{ exitReason = $exitReason; exitCode = $exitCode; exited = (Get-Date).ToString('s') }
    try { $mutex.ReleaseMutex() } catch { }
    $mutex.Dispose()
}
exit $exitCode
