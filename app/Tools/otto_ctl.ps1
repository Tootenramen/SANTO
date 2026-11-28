<#
otto_ctl.ps1 - the one control for the supervised Otto operation. 2026-09-28. VIBE_CODEX.md sec62.

    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 status
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 on                      # TURN THE MACHINE ON
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 on  -Category features    # lift one category's stop
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 off                     # stop everything, gracefully
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 off -Category features    # stop one category
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 off -Now                # stop and end the processes
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 unquarantine features
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 supervisor-start
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 supervisor-stop
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 install-autostart       # logon task, current user, no admin
    powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 uninstall-autostart

THE SWITCH IS THE MARKER. Tools\OTTO_STOP present = the machine is off, and nothing anywhere will launch a
worker: not the supervisor, not the logon task, not a recovery attempt. 'on' is the only thing that removes it,
and only a person (or a session that person told to) runs 'on'. Nothing removes it automatically.
Every 'on' and 'off' is recorded in Saved\otto_orchestrator\switch.json. A marker that disappears WITHOUT an
'on' on record is put back by the supervisor: deleting the file by hand does not turn the machine on. Creating it
by hand does turn the machine off.
A category may be given as 'on combat' or 'on -Category features'. Both mean that one category.

'off' is graceful: it creates the marker, the hooks then let each running session end its turn, and each driver
exits after its current session. Nothing is killed and no lock is orphaned. 'off -Now' also ends the processes,
and only the ones proven to belong to this project's drivers: the driver by the pid in its own state file with a
matching command line, then that driver's own children. It never kills by executable name. A build a session had
started is left to finish. Locks held by a category that was ended this way are listed, not broken.

Worker sessions may run 'status' and 'off'. They may not run anything that starts, resumes, reconfigures or
force-ends the operation. A worker session is recognised by the process it descends from (a driver, or a headless
claude the driver started), not only by OTTO_LOOP, which a shell can clear.
#>
param(
    [Parameter(Position = 0)][string]$Command = 'status',
    [Parameter(Position = 1)][string]$Target = '',
    [string]$Category = '',
    [switch]$Now,
    [string]$Root = '',
    [string]$SupervisorArgs = '',      # tests pass stub arguments; production leaves it empty
    [string]$TaskName = 'OTTO Supervisor'
)
$ErrorActionPreference = 'Continue'
if (-not $Root) { $Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path) }
$Root = (Resolve-Path $Root).Path.TrimEnd('\')
$tools = Join-Path $Root 'Tools'
$orch = Join-Path $Root 'Saved\otto_orchestrator'
$sessionsRoot = Join-Path $Root 'Saved\otto_sessions'
$supervisor = Join-Path $tools 'otto_supervisor.ps1'
$stopAll = Join-Path $tools 'OTTO_STOP'
$stopSupervisor = Join-Path $tools 'OTTO_SUPERVISOR_STOP'
New-Item -ItemType Directory -Force $orch, (Join-Path $orch 'history'), (Join-Path $orch 'quarantine') | Out-Null

$md5 = [System.Security.Cryptography.MD5]::Create()
$rootHash = ([System.BitConverter]::ToString($md5.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Root.ToLowerInvariant()))) -replace '-', '').Substring(0, 8)
$supervisorMutex = "Global\OTTO-Supervisor-$rootHash"

function Test-MutexExists([string]$name) {
    $m = $null
    try { if ([System.Threading.Mutex]::TryOpenExisting($name, [ref]$m)) { $m.Dispose(); return $true } } catch { }
    return $false
}
function Add-History([string]$msg) {
    $f = Join-Path $orch ("history\" + (Get-Date -Format 'yyyy-MM-dd') + '.md')
    try { Add-Content -Path $f -Value ("- " + (Get-Date).ToString('s') + "  " + $msg) -Encoding utf8 } catch { }
    Write-Host $msg
}
function Get-CategoryIds {
    try { return @((Get-Content (Join-Path $tools 'otto_categories.json') -Raw | ConvertFrom-Json).categories | ForEach-Object { [string]$_.id }) } catch { return @() }
}
function Get-CategoryAgent([string]$id) {
    try { return [string](((Get-Content (Join-Path $tools 'otto_categories.json') -Raw | ConvertFrom-Json).categories | Where-Object { $_.id -eq $id }).agent) } catch { return '' }
}
function Assert-Category([string]$id) {
    $ids = Get-CategoryIds
    if ($ids -notcontains $id) { Write-Host "'$id' is not a category. Known: $($ids -join ', ')"; exit 2 }
}
function Test-InsideWorker {
    if ($env:OTTO_LOOP -eq '1') { return $true }
    $id = $PID
    for ($i = 0; $i -lt 16 -and $id; $i++) {
        $pr = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
        if (-not $pr) { break }
        $cl = [string]$pr.CommandLine
        if ($i -gt 0) {
            if ($cl -match 'otto_loop\.ps1') { return $true }
            if ($pr.Name -eq 'claude.exe' -and $cl -match '(\s|^)-p(\s|$)' -and $cl -match 'dangerously-skip-permissions' -and $cl -match '--name\s') { return $true }
        }
        if ([int]$pr.ParentProcessId -eq $id) { break }
        $id = [int]$pr.ParentProcessId
    }
    return $false
}
function Assert-Operator([string]$what) {
    if (Test-InsideWorker) {
        Write-Host "REFUSED: '$what' starts, resumes, reconfigures or force-ends the operation, and this is a worker session. Write the need under FOR THE DIRECTOR in BACKLOG.md instead."
        exit 3
    }
}
$switchFile = Join-Path $orch 'switch.json'
# Record what the operator asked for BEFORE the marker is touched, so the supervisor never sees a marker move
# that it cannot explain.
function Set-Switch([string]$id, [string]$state, [string]$by) {
    $sw = $null
    try { if (Test-Path $switchFile) { $sw = Get-Content $switchFile -Raw | ConvertFrom-Json } } catch { }
    $o = [ordered]@{ global = $null; categories = [ordered]@{}; restored = @() }
    if ($sw) {
        $o.global = $sw.global
        if ($sw.categories) { foreach ($pp in $sw.categories.PSObject.Properties) { $o.categories[$pp.Name] = $pp.Value } }
        if ($sw.restored) { $o.restored = @($sw.restored) }
    }
    $entry = [ordered]@{ state = $state; at = (Get-Date).ToString('s'); by = $by }
    if ($id) { $o.categories[$id] = $entry } else { $o.global = $entry }
    $tmp = "$switchFile.$PID.tmp"
    [System.IO.File]::WriteAllText($tmp, ($o | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
    for ($i = 0; $i -lt 20; $i++) {
        try {
            if ([System.IO.File]::Exists($switchFile)) { [System.IO.File]::Replace($tmp, $switchFile, [NullString]::Value) } else { [System.IO.File]::Move($tmp, $switchFile) }
            return
        } catch { Start-Sleep -Milliseconds 100 }
    }
    throw "could not record the switch in $switchFile"
}
function Start-Supervisor {
    if (Test-MutexExists $supervisorMutex) { Write-Host 'The supervisor is already running.'; return $true }
    # When the logon task is installed for THIS project, start the supervisor through it. The task then counts as
    # running, so its 10-minute watchdog trigger is ignored (MultipleInstances IgnoreNew) instead of opening a
    # PowerShell that meets the mutex and exits, every ten minutes, for as long as the machine is on.
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($task -and (@($task.Actions | Where-Object { $_.Arguments -and $_.Arguments.Contains($supervisor) }).Count -gt 0) -and -not $SupervisorArgs) {
        try {
            Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
            for ($i = 0; $i -lt 40; $i++) { if (Test-MutexExists $supervisorMutex) { Write-Host "Supervisor started through the scheduled task '$TaskName'."; return $true }; Start-Sleep -Milliseconds 500 }
            Write-Host "The scheduled task '$TaskName' was started but no supervisor reported in; starting it directly."
        } catch { Write-Host "Could not start the scheduled task '$TaskName' ($($_.Exception.Message)); starting the supervisor directly." }
    }
    $cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"' -f $supervisor
    if ($SupervisorArgs) { $cmd = "$cmd $SupervisorArgs" }
    try {
        $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $Root } -ErrorAction Stop
        if ($r.ReturnValue -ne 0) { Write-Host "Could not start the supervisor (Win32_Process.Create returned $($r.ReturnValue))."; return $false }
    } catch { Write-Host "Could not start the supervisor: $($_.Exception.Message)"; return $false }
    for ($i = 0; $i -lt 40; $i++) { if (Test-MutexExists $supervisorMutex) { Write-Host "Supervisor started (pid $($r.ProcessId))."; return $true }; Start-Sleep -Milliseconds 500 }
    Write-Host 'The supervisor process was created but did not report in within 20 s. See Saved\otto_orchestrator\supervisor.log.'
    return $false
}
function Show-Status {
    $alive = Test-MutexExists $supervisorMutex
    if (-not $alive) {
        # nobody is keeping the status fresh, so take one reading. It decides and launches nothing.
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $supervisor -Root $Root -Once -DryRun | Out-Null
    }
    $s = $null
    try { $s = Get-Content (Join-Path $orch 'status.json') -Raw | ConvertFrom-Json } catch { }
    Write-Host ''
    Write-Host ("Supervisor : " + $(if ($alive) { 'RUNNING' } else { 'not running' + $(if (Test-Path $stopSupervisor) { ' (Tools\OTTO_SUPERVISOR_STOP is present)' } else { '' }) }))
    Write-Host ("Machine    : " + $(if (Test-Path $stopAll) { 'OFF  (Tools\OTTO_STOP is present)' } else { 'ON' }))
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Write-Host ("Autostart  : " + $(if ($task) { "installed ($($task.State))" } else { 'not installed' }))
    if ($s) {
        Write-Host "Status as of $($s.at)"
        Write-Host ''
        $s.workers | ForEach-Object { [pscustomobject]@{ Category = $_.id; State = $_.state; 'Context%' = $_.contextPct; Cycle = $_.cycle; Deaths = $_.recentDriverDeaths; Detail = $_.detail } } | Format-Table -AutoSize -Wrap | Out-String -Width 200 | Write-Host
        if (@($s.problems).Count) { Write-Host 'Needs attention:'; $s.problems | ForEach-Object { Write-Host "  - $_" } }
        if (@($s.locks).Count) { $s.locks | ForEach-Object { Write-Host "  lock $($_.lock) held by $($_.holder) for $($_.ageMinutes) min" } }
    }
    Write-Host "Digest: $Root\Saved\otto_orchestrator_status.md"
}
# The processes that provably belong to one category's driver: the driver itself, then its own children.
function Get-OwnedProcesses([string]$id) {
    $out = @()
    $ds = $null
    try { $ds = Get-Content (Join-Path $sessionsRoot "$id\driver_state.json") -Raw | ConvertFrom-Json } catch { }
    if (-not $ds -or -not $ds.pid) { return $out }
    if (-not (Test-MutexExists "Global\OTTO-Driver-$rootHash-$id")) { return $out }
    $d = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$ds.pid)" -ErrorAction SilentlyContinue
    if (-not $d) { return $out }
    $isDriver = ($d.Name -match '^(powershell|pwsh)\.exe$') -and $d.CommandLine -and ($d.CommandLine -match 'otto_loop') -and ($d.CommandLine -match ('-Category\s+"?' + [regex]::Escape($id) + '"?(\s|$)'))
    if (-not $isDriver) { Write-Host "  pid $($ds.pid) is recorded as the '$id' driver but its command line does not match; leaving it alone."; return $out }
    $kids = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$([int]$ds.pid)" -ErrorAction SilentlyContinue)
    foreach ($k in $kids) {
        $mine = ($k.Name -eq 'claude.exe' -and $k.CommandLine -match ('--name\s+"?' + [regex]::Escape($id) + '"?(\s|$)')) -or ($k.CommandLine -match 'otto_live\.py')
        if ($mine) { $out += [pscustomobject]@{ Pid = [int]$k.ProcessId; Role = $(if ($k.Name -eq 'claude.exe') { 'session' } else { 'tailer' }); Name = $k.Name } }
        else { Write-Host "  child pid $($k.ProcessId) ($($k.Name)) of the '$id' driver is not a session or tailer; leaving it alone." }
    }
    $out += [pscustomobject]@{ Pid = [int]$d.ProcessId; Role = 'driver'; Name = $d.Name }
    return $out
}

if (@('on', 'off') -contains $Command.ToLowerInvariant() -and $Target) {
    if ($Category -and ($Category -ne $Target)) { Write-Host "Two different categories were given ('$Target' and -Category '$Category'). Nothing was changed."; exit 2 }
    $Category = $Target
}
elseif ($Target -and $Command.ToLowerInvariant() -ne 'unquarantine') { Write-Host "'$Command' takes no target ('$Target'). Nothing was changed."; exit 2 }

switch ($Command.ToLowerInvariant()) {
    'status' { Show-Status }

    'on' {
        Assert-Operator 'on'
        if ($Category) {
            Assert-Category $Category
            $f = Join-Path $tools "OTTO_STOP_$Category"
            Set-Switch $Category 'on' 'otto_ctl.ps1 on'
            if (Test-Path $f) { Remove-Item $f -Force; Add-History "ON (category) - Tools\OTTO_STOP_$Category removed by otto_ctl.ps1" } else { Write-Host "No stop marker for '$Category'." }
            if (Test-Path $stopAll) { Write-Host 'Note: the global Tools\OTTO_STOP is still present, so nothing will launch. Run "on" without -Category to lift it.' }
        } else {
            $missing = @(Get-CategoryIds | Where-Object { -not (Test-Path (Join-Path $tools "otto\$_\NEXT_SESSION_PROMPT.md")) })
            if ($missing.Count) { Write-Host "Not turning on: no prompt file for $($missing -join ', ')."; exit 2 }
            if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { Write-Host 'Not turning on: the claude CLI is not on PATH.'; exit 2 }
            Set-Switch '' 'on' 'otto_ctl.ps1 on'
            if (Test-Path $stopAll) { Remove-Item $stopAll -Force; Add-History 'ON - Tools\OTTO_STOP removed by otto_ctl.ps1. The supervisor launches one driver per category.' } else { Write-Host 'The machine was already on (no global stop marker).' }
        }
        if (Test-Path $stopSupervisor) { Remove-Item $stopSupervisor -Force; Add-History 'Tools\OTTO_SUPERVISOR_STOP removed by otto_ctl.ps1 on' }
        [void](Start-Supervisor)
        Start-Sleep -Seconds 3
        Show-Status
    }

    'off' {
        if ($Now) { Assert-Operator 'off -Now' }
        $ids = @()
        if ($Category) {
            Assert-Category $Category
            Set-Switch $Category 'off' 'otto_ctl.ps1 off'
            New-Item -ItemType File -Force (Join-Path $tools "OTTO_STOP_$Category") | Out-Null
            Add-History "OFF (category) - Tools\OTTO_STOP_$Category created by otto_ctl.ps1$(if ($Now) { ' -Now' } else { '' })"
            $ids = @($Category)
        } else {
            Set-Switch '' 'off' 'otto_ctl.ps1 off'
            New-Item -ItemType File -Force $stopAll | Out-Null
            Add-History "OFF - Tools\OTTO_STOP created by otto_ctl.ps1$(if ($Now) { ' -Now' } else { '' })"
            $ids = Get-CategoryIds
        }
        if ($Now) {
            foreach ($id in $ids) {
                $owned = @(Get-OwnedProcesses $id)
                if (-not $owned.Count) {
                    # no driver. A session it started may have outlived it: proved ours by the session id the driver pinned
                    $ods = $null; try { $ods = Get-Content (Join-Path $sessionsRoot "$id\driver_state.json") -Raw | ConvertFrom-Json } catch { }
                    $sid = if ($ods) { [string]$ods.sessionId } else { '' }
                    $orph = @()
                    if ($sid -and -not (Test-MutexExists "Global\OTTO-Driver-$rootHash-$id")) {
                        $orph = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($sid) -and ($_.CommandLine -match ('--name\s+"?' + [regex]::Escape($id) + '"?(\s|$)')) })
                    }
                    if (-not $orph.Count) { Write-Host "  $id : no running driver."; continue }
                    foreach ($o in $orph) { try { Stop-Process -Id $o.ProcessId -Force -ErrorAction Stop; Add-History "ENDED $id session pid $($o.ProcessId), which had outlived its driver (off -Now)" } catch { Write-Host "  could not end session pid $($o.ProcessId): $($_.Exception.Message)" } }
                }
                # children first, the driver last, so the driver cannot start anything new in between
                $driverEnded = $false
                foreach ($p in $owned) {
                    try { Stop-Process -Id $p.Pid -Force -ErrorAction Stop; Add-History "ENDED $id $($p.Role) pid $($p.Pid) (off -Now)"; if ($p.Role -eq 'driver') { $driverEnded = $true } } catch { Write-Host "  could not end $($p.Role) pid $($p.Pid): $($_.Exception.Message)" }
                }
                if ($driverEnded) {
                    # the driver could not write its own exit; record that an operator ended it so this is not read as a crash
                    $sf = Join-Path $sessionsRoot "$id\driver_state.json"
                    try {
                        $st = Get-Content $sf -Raw | ConvertFrom-Json
                        $stamp = (Get-Date).ToString('s')
                        foreach ($kv in @{ state = 'exited'; exitReason = 'operator-ended'; exitCode = 0; exited = $stamp; updated = $stamp }.GetEnumerator()) { $st | Add-Member -NotePropertyName $kv.Key -NotePropertyValue $kv.Value -Force }
                        [System.IO.File]::WriteAllText($sf, ($st | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
                    } catch { Write-Host "  could not record the operator stop for '$id': $($_.Exception.Message)" }
                }
                $agent = Get-CategoryAgent $id
                $held = @(Get-ChildItem (Join-Path $Root '.otto_locks') -Recurse -Force -Include '*.lock', '*.claim' -ErrorAction SilentlyContinue | Where-Object { (Get-Content $_.FullName -ErrorAction SilentlyContinue) -contains "holder=$agent" })
                foreach ($h in $held) { Write-Host "  $id : '$agent' still holds $($h.Name). It was ended mid-work, so check nothing is running and release it with: bash Tools/otto_lock.sh break <name-or-path> `"ended by off -Now`"" }
            }
            Write-Host 'Builds or batch jobs a session had started are left to finish. Check: bash Tools/otto_lock.sh status'
        } else {
            Write-Host 'Graceful stop: each running session ends its current turn, then its driver exits. Nothing is killed.'
        }
        Show-Status
    }

    'unquarantine' {
        Assert-Operator 'unquarantine'
        if (-not $Target) { $Target = $Category }
        Assert-Category $Target
        # the supervisor owns its own bookkeeping; this asks it to clear the category on its next pass
        New-Item -ItemType File -Force (Join-Path $orch "quarantine\$Target.clear") | Out-Null
        Add-History "UNQUARANTINE requested for $Target by otto_ctl.ps1"
        if (-not (Test-MutexExists $supervisorMutex)) { Write-Host 'The supervisor is not running; the request is applied when it next starts.' }
    }

    'supervisor-start' {
        Assert-Operator 'supervisor-start'
        if (Test-Path $stopSupervisor) { Remove-Item $stopSupervisor -Force; Add-History 'Tools\OTTO_SUPERVISOR_STOP removed by otto_ctl.ps1 supervisor-start' }
        [void](Start-Supervisor)
    }

    'supervisor-stop' {
        Assert-Operator 'supervisor-stop'
        New-Item -ItemType File -Force $stopSupervisor | Out-Null
        Add-History 'Tools\OTTO_SUPERVISOR_STOP created by otto_ctl.ps1. The supervisor exits on its next pass and stays stopped until supervisor-start or on.'
        for ($i = 0; $i -lt 90; $i++) { if (-not (Test-MutexExists $supervisorMutex)) { Write-Host 'Supervisor stopped. Drivers are unaffected.'; break }; Start-Sleep -Seconds 1 }
        if (Test-MutexExists $supervisorMutex) { Write-Host 'The supervisor has not exited yet; it will on its next pass.' }
    }

    'install-autostart' {
        Assert-Operator 'install-autostart'
        try {
            $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
            if ($existing -and ([string]$existing.Actions[0].Arguments) -notlike "*$supervisor*") {
                Write-Host "Task '$TaskName' already exists for a different project copy ($($existing.Actions[0].Arguments)). Not replacing it; pass -TaskName to install a separate task."
                exit 2
            }
            $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$supervisor`"" -WorkingDirectory $Root -ErrorAction Stop
            $atLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME -ErrorAction Stop
            # The repeating trigger is the watchdog for the supervisor itself: if it has died, the next tick starts it;
            # if it is alive, the new copy meets the mutex and exits at once.
            $repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 10) -ErrorAction Stop
            $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 7 -MultipleInstances IgnoreNew -ErrorAction Stop
            Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($atLogon, $repeat) -Settings $settings -Description 'Outer supervisor for the the project Otto workers. Launches nothing while Tools\OTTO_STOP exists.' -Force -ErrorAction Stop | Out-Null
            if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) { throw 'the task is not there after registering it' }
            Add-History "AUTOSTART INSTALLED - scheduled task '$TaskName' (at logon, and every 10 min as a watchdog)"
            Write-Host "Start it now with: Start-ScheduledTask -TaskName '$TaskName'"
        } catch {
            Write-Host "AUTOSTART NOT INSTALLED: $($_.Exception.Message)"
            exit 1
        }
    }

    'uninstall-autostart' {
        Assert-Operator 'uninstall-autostart'
        if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) { Write-Host "There is no scheduled task '$TaskName'."; exit 0 }
        try {
            Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop
            Add-History "AUTOSTART REMOVED - scheduled task '$TaskName'"
        } catch { Write-Host "AUTOSTART NOT REMOVED: $($_.Exception.Message)"; exit 1 }
    }

    default {
        Write-Host "Unknown command '$Command'. Commands: status, on, off, unquarantine, supervisor-start, supervisor-stop, install-autostart, uninstall-autostart"
        exit 2
    }
}
