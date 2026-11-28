<#
otto_supervisor_test.ps1 - isolated recovery tests for the supervised Otto operation. 2026-09-28. sec62.

Builds a throwaway project root under %TEMP%, copies the REAL driver, supervisor and control script into it, and
replaces only the claude CLI with a stub. Nothing here touches the real project, its stop marker, its locks or its
workers: every mutex is keyed on the root path, so the test operation and the real one cannot see each other.
No Claude session, no App, no build is started. The only processes it ends are test drivers it launched itself,
identified by pid from their own state file and a command line that names the throwaway root.

    powershell -ExecutionPolicy Bypass -File Tools\otto_supervisor_test.ps1
Exit code 0 = every check passed. The report is printed and saved to Saved\otto_orchestrator\evidence\.
#>
param([switch]$Keep)
$ErrorActionPreference = 'Continue'
$realRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$T = Join-Path $env:TEMP ("otto_test_" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$tools = Join-Path $T 'Tools'
New-Item -ItemType Directory -Force $tools, (Join-Path $T 'Saved'), (Join-Path $T '.otto_locks\checkouts'), (Join-Path $T 'stub') | Out-Null
foreach ($f in 'otto_loop.ps1', 'otto_supervisor.ps1', 'otto_ctl.ps1', 'otto_live.py') { Copy-Item (Join-Path $realRoot "Tools\$f") $tools }
function Get-HistoryText { $h = @(Get-ChildItem (Join-Path $T 'Saved\otto_orchestrator\history') -Filter '*.md' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch 'digest' }); if ($h.Count) { @(Get-Content $h[0].FullName) } else { @() } }
function Count-History([string]$pattern) { @(Get-HistoryText | Where-Object { $_ -match $pattern }).Count }
$cats = 'alpha', 'beta'
$reg = @{ categories = @($cats | ForEach-Object { @{ id = $_; agent = "test-$_"; label = $_; focus = 'test'; owns = @("src/$_/**") } }) }
[IO.File]::WriteAllText((Join-Path $tools 'otto_categories.json'), ($reg | ConvertTo-Json -Depth 5))
foreach ($c in $cats) {
    New-Item -ItemType Directory -Force (Join-Path $tools "otto\$c") | Out-Null
    [IO.File]::WriteAllText((Join-Path $tools "otto\$c\NEXT_SESSION_PROMPT.md"), "test prompt`n=== WHERE THINGS STAND ===`nnothing`n=== WHAT TO BUILD NEXT ===`n1. test item for $c`n")
}
# The stub stands in for `claude -p`. It reads stub\<name>.json each run, so a test changes behaviour by rewriting it.
$stub = Join-Path $T 'stub\claude_stub.ps1'
[IO.File]::WriteAllText($stub, @'
$name = 'default'
for ($i = 0; $i -lt $args.Count; $i++) { if ($args[$i] -eq '--name') { $name = $args[$i + 1] } }
$root = (Get-Location).Path
$cfg = @{ sleepSeconds = 3; exitCode = 0; rewriteHandoff = $true; declareIdle = $false; thinIdle = $false; say = 'stub session done' }
$cf = Join-Path $root "stub\$name.json"
if (Test-Path $cf) { try { $j = Get-Content $cf -Raw | ConvertFrom-Json; foreach ($p in $j.PSObject.Properties) { $cfg[$p.Name] = $p.Value } } catch { } }
Add-Content -Path (Join-Path $root "stub\$name.runs.txt") -Value ((Get-Date).ToString('s') + ' ' + ($args -join ' '))
Start-Sleep -Seconds ([int]$cfg.sleepSeconds)
if ($cfg.declareIdle) {
    $d = Join-Path $root "Saved\otto_sessions\$name"
    New-Item -ItemType Directory -Force $d | Out-Null
    $why = if ($cfg.thinIdle) { '.' } else { 'the test stub has nothing left that it is allowed to do' }
    [IO.File]::WriteAllText((Join-Path $d 'QUEUE_IDLE.json'), ('{"declared":"now","examined":[{"item":"test item","why_not_actionable":"' + $why + '"}],"waiting_on":["the test"]}'))
}
if ($cfg.rewriteHandoff) { Add-Content -Path (Join-Path $root "Tools\otto\$name\NEXT_SESSION_PROMPT.md") -Value ("handoff " + (Get-Date).ToString('o')) }
Write-Output $cfg.say
exit ([int]$cfg.exitCode)
'@)
function Set-Stub([string]$name, [hashtable]$cfg) { [IO.File]::WriteAllText((Join-Path $T "stub\$name.json"), ($cfg | ConvertTo-Json)) }
foreach ($c in $cats) { Set-Stub $c @{ sleepSeconds = 4; exitCode = 0; rewriteHandoff = $true; declareIdle = $false } }

$driverArgs = "-ClaudeCommand `"$stub`" -PauseSeconds 2 -FailureBaseMinutes 0 -MaxSessionFailures 2 -IdleRecheckHours 1"
# every wait is shortened through the supervisor's own local tuning file, exactly as an operator would tune it
[IO.File]::WriteAllText((Join-Path $tools 'otto_supervisor.local.json'), (@{ IntervalSeconds = 2; BackoffBaseSeconds = 3; MaxFailures = 3; FailureWindowMinutes = 30; DriverExtraArgs = $driverArgs } | ConvertTo-Json))
$supArgs = ''
$ctl = Join-Path $tools 'otto_ctl.ps1'
$sup = Join-Path $tools 'otto_supervisor.ps1'
$results = New-Object System.Collections.Generic.List[object]
function Check([string]$name, [bool]$ok, [string]$detail) {
    $results.Add([pscustomobject]@{ Result = $(if ($ok) { 'PASS' } else { 'FAIL' }); Check = $name; Detail = $detail })
    Write-Host ("{0}  {1}  {2}" -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $name, $detail)
}
function Get-TestDrivers([string]$id) {
    @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($T) -and $_.CommandLine -match 'otto_loop\.ps1' -and $_.CommandLine -match ("-Category\s+$id(\s|$)") })
}
function Get-TestSupervisors { @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($T) -and $_.CommandLine -match 'otto_supervisor\.ps1' -and $_.CommandLine -notmatch '-Once' }) }
function Get-Status { try { Get-Content (Join-Path $T 'Saved\otto_orchestrator\status.json') -Raw -ErrorAction Stop | ConvertFrom-Json } catch { $null } }
function Get-State([string]$id) { $s = Get-Status; if ($s) { [string](($s.workers | Where-Object { $_.id -eq $id }).state) } else { '' } }
function Get-DriverState([string]$id) { try { Get-Content (Join-Path $T "Saved\otto_sessions\$id\driver_state.json") -Raw -ErrorAction Stop | ConvertFrom-Json } catch { $null } }
function Wait-Until([scriptblock]$test, [int]$seconds) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep -Milliseconds 700 }; return [bool](& $test) }
function End-TestDriver([string]$id) {
    $ds = Get-DriverState $id
    $d = Get-TestDrivers $id | Where-Object { $_.ProcessId -eq [int]$ds.pid }
    if ($d) { Stop-Process -Id $d.ProcessId -Force; return $true }
    return $false
}
function Runs([string]$id) { $f = Join-Path $T "stub\$id.runs.txt"; if (Test-Path $f) { @(Get-Content $f).Count } else { 0 } }

Write-Host "Test root: $T"
try {
    # ---- 1. the stop marker outranks the supervisor --------------------------------------------------------------
    New-Item -ItemType File -Force (Join-Path $tools 'OTTO_STOP') | Out-Null
    $p = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$sup`"" -WindowStyle Hidden -PassThru
    [void](Wait-Until { (Get-Status) -ne $null } 25)
    Start-Sleep -Seconds 6
    Check 'stop marker: supervisor running, no driver launched' ((@(Get-TestDrivers 'alpha').Count + @(Get-TestDrivers 'beta').Count) -eq 0 -and (Get-State 'alpha') -eq 'stopped-global') "alpha=$(Get-State 'alpha') beta=$(Get-State 'beta') drivers=$(@(Get-TestDrivers 'alpha').Count + @(Get-TestDrivers 'beta').Count)"
    Check 'stop marker: still present after supervisor passes' (Test-Path (Join-Path $tools 'OTTO_STOP')) ''
    Check 'stop marker: no stub session ever ran' (((Runs 'alpha') + (Runs 'beta')) -eq 0) "runs=$((Runs 'alpha') + (Runs 'beta'))"

    # ---- 2. one supervisor only ----------------------------------------------------------------------------------
    $p2 = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$sup`"" -WindowStyle Hidden -PassThru
    $exited = $p2.WaitForExit(20000)
    Check 'second supervisor exits at once' ($exited -and @(Get-TestSupervisors).Count -eq 1) "exited=$exited supervisors=$(@(Get-TestSupervisors).Count)"

    # ---- 3. turning on launches exactly one driver per category --------------------------------------------------
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl on | Out-Null
    $ok = Wait-Until { @(Get-TestDrivers 'alpha').Count -eq 1 -and @(Get-TestDrivers 'beta').Count -eq 1 -and (Runs 'alpha') -ge 1 -and (Runs 'beta') -ge 1 } 40
    Check 'on: one driver per category, sessions started' $ok "alpha drivers=$(@(Get-TestDrivers 'alpha').Count) beta drivers=$(@(Get-TestDrivers 'beta').Count) runs=$(Runs 'alpha')/$(Runs 'beta')"
    Start-Sleep -Seconds 8
    Check 'several passes later: still exactly one driver each' (@(Get-TestDrivers 'alpha').Count -eq 1 -and @(Get-TestDrivers 'beta').Count -eq 1) "alpha=$(@(Get-TestDrivers 'alpha').Count) beta=$(@(Get-TestDrivers 'beta').Count)"
    $st = Get-State 'alpha'
    Check 'healthy driver is reported, not relaunched' (@('session-running', 'between-sessions', 'starting', 'launched') -contains $st) "alpha state=$st launches=$((Get-Status).workers[0].launches)"

    # ---- 4. a duplicate driver cannot start ----------------------------------------------------------------------
    $before = Runs 'alpha'
    $d = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $tools 'otto_loop.ps1')`" -Category alpha -NoMissionControl $driverArgs" -WindowStyle Hidden -PassThru
    $exited = $d.WaitForExit(20000)
    Check 'duplicate driver exits with code 3' ($exited -and $d.ExitCode -eq 3) "exit=$($d.ExitCode)"
    $u = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $tools 'otto_loop.ps1')`" -Category nosuch -NoMissionControl $driverArgs" -WindowStyle Hidden -PassThru
    [void]$u.WaitForExit(20000)
    Check 'unknown category is refused with code 4' ($u.ExitCode -eq 4) "exit=$($u.ExitCode)"
    Check 'unknown category started no session' ((Runs 'nosuch') -eq 0) "nosuch runs=$(Runs 'nosuch')"

    # ---- 5. a dead driver is recovered, with evidence, and the other category is untouched -----------------------
    $betaPid = (Get-TestDrivers 'beta')[0].ProcessId
    $killed = End-TestDriver 'alpha'
    $ok = Wait-Until { @(Get-TestDrivers 'alpha').Count -eq 1 -and (Get-DriverState 'alpha').pid -ne $null -and (Get-TestDrivers 'alpha')[0].ProcessId -eq [int](Get-DriverState 'alpha').pid -and @(Get-ChildItem (Join-Path $T 'Saved\otto_orchestrator\incidents') -Directory -ErrorAction SilentlyContinue).Count -ge 1 } 45
    Check 'dead driver: relaunched after backoff' ($killed -and $ok) "killed=$killed relaunched=$ok"
    Check 'dead driver: evidence preserved' (@(Get-ChildItem (Join-Path $T 'Saved\otto_orchestrator\incidents') -Directory -ErrorAction SilentlyContinue).Count -ge 1) "incidents=$(@(Get-ChildItem (Join-Path $T 'Saved\otto_orchestrator\incidents') -Directory -ErrorAction SilentlyContinue).Count)"
    Check 'dead driver: other category never restarted' (@(Get-TestDrivers 'beta').Count -eq 1 -and (Get-TestDrivers 'beta')[0].ProcessId -eq $betaPid) "beta pid before=$betaPid now=$((Get-TestDrivers 'beta')[0].ProcessId)"

    # ---- 6. repeated death is isolated ---------------------------------------------------------------------------
    for ($k = 0; $k -lt 4 -and (Get-State 'alpha') -ne 'quarantined'; $k++) {
        [void](Wait-Until { @(Get-TestDrivers 'alpha').Count -eq 1 -and [int](Get-DriverState 'alpha').pid -eq (Get-TestDrivers 'alpha')[0].ProcessId } 40)
        [void](End-TestDriver 'alpha')
        [void](Wait-Until { (Get-State 'alpha') -eq 'quarantined' -or (@(Get-TestDrivers 'alpha').Count -eq 1 -and [int](Get-DriverState 'alpha').pid -eq (Get-TestDrivers 'alpha')[0].ProcessId) } 40)
    }
    [void](Wait-Until { (Get-State 'alpha') -eq 'quarantined' } 20)
    Check 'repeated death: category quarantined' ((Get-State 'alpha') -eq 'quarantined' -and (Test-Path (Join-Path $T 'Saved\otto_orchestrator\quarantine\alpha.json'))) "alpha=$(Get-State 'alpha')"
    Start-Sleep -Seconds 8
    Check 'quarantine: no further launches (no restart storm)' (@(Get-TestDrivers 'alpha').Count -eq 0) "alpha drivers=$(@(Get-TestDrivers 'alpha').Count)"
    Check 'quarantine: healthy category keeps running' (@(Get-TestDrivers 'beta').Count -eq 1 -and (Get-TestDrivers 'beta')[0].ProcessId -eq $betaPid) "beta pid=$((Get-TestDrivers 'beta')[0].ProcessId)"
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl unquarantine alpha | Out-Null
    $ok = Wait-Until { @(Get-TestDrivers 'alpha').Count -eq 1 } 40
    Check 'unquarantine: category comes back' $ok "alpha drivers=$(@(Get-TestDrivers 'alpha').Count)"

    # ---- 7. failing sessions: the driver backs off, gives up, and is quarantined ----------------------------------
    Set-Stub 'beta' @{ sleepSeconds = 1; exitCode = 1; rewriteHandoff = $false; declareIdle = $false; say = 'boom' }
    $ok = Wait-Until { (Get-State 'beta') -eq 'quarantined' } 90
    $ds = Get-DriverState 'beta'
    Check 'failing sessions: driver gives up with repeated-session-failure' ($ds.state -eq 'exited' -and $ds.exitReason -eq 'repeated-session-failure') "state=$($ds.state) reason=$($ds.exitReason)"
    Check 'failing sessions: supervisor quarantines instead of relaunching' ($ok -and @(Get-TestDrivers 'beta').Count -eq 0) "beta=$(Get-State 'beta') drivers=$(@(Get-TestDrivers 'beta').Count)"
    Check 'failing sessions: recorded in CYCLES.md' ((Get-Content (Join-Path $T 'Saved\otto_sessions\beta\CYCLES.md') -Raw) -match 'FAILED') ''
    # a usage limit is a wait, never a quarantine
    Set-Stub 'beta' @{ sleepSeconds = 1; exitCode = 1; rewriteHandoff = $false; declareIdle = $false; say = 'Claude usage limit reached. Your limit will reset at 3am.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl unquarantine beta | Out-Null
    $ok = Wait-Until { (Get-DriverState 'beta').state -eq 'usage-limit-wait' -and (Get-State 'beta') -eq 'usage-limit-wait' } 60
    $launchesThen = [int](((Get-Status).workers | Where-Object { $_.id -eq 'beta' }).launches)
    Start-Sleep -Seconds 10
    $launchesNow = [int](((Get-Status).workers | Where-Object { $_.id -eq 'beta' }).launches)
    Check 'usage limit: driver waits, is not counted as failing' ($ok -and (Get-State 'beta') -eq 'usage-limit-wait' -and @(Get-TestDrivers 'beta').Count -eq 1) "driver=$((Get-DriverState 'beta').state) supervisor=$(Get-State 'beta')"
    Check 'usage limit: no relaunch while it waits' ($launchesNow -eq $launchesThen -and -not (Test-Path (Join-Path $T 'Saved\otto_orchestrator\quarantine\beta.json'))) "launches $launchesThen -> $launchesNow"
    Set-Stub 'beta' @{ sleepSeconds = 4; exitCode = 0; rewriteHandoff = $true; declareIdle = $false }

    # ---- 8. an exhausted queue is a resting state, not a failure -------------------------------------------------
    # a declaration that says nothing is not a declaration: the driver keeps going
    Set-Stub 'alpha' @{ sleepSeconds = 2; exitCode = 0; rewriteHandoff = $true; declareIdle = $true; thinIdle = $true }
    $runsThin = Runs 'alpha'
    [void](Wait-Until { (Runs 'alpha') -ge ($runsThin + 2) } 60)
    Check 'idle queue: a declaration that says nothing is not accepted' ((Runs 'alpha') -ge ($runsThin + 2) -and (Get-DriverState 'alpha').state -ne 'idle-queue') "runs $runsThin -> $(Runs 'alpha'), state=$((Get-DriverState 'alpha').state)"
    Set-Stub 'alpha' @{ sleepSeconds = 2; exitCode = 0; rewriteHandoff = $true; declareIdle = $true }
    $ok = Wait-Until { (Get-DriverState 'alpha').state -eq 'idle-queue' } 60
    $runsAtIdle = Runs 'alpha'
    Start-Sleep -Seconds 10
    Check 'idle queue: driver rests' ($ok -and (Get-DriverState 'alpha').state -eq 'idle-queue') "state=$((Get-DriverState 'alpha').state)"
    Check 'idle queue: no session is started while idle' ((Runs 'alpha') -eq $runsAtIdle) "runs $runsAtIdle -> $(Runs 'alpha')"
    Check 'idle queue: supervisor reports idle, does not relaunch' ((Get-State 'alpha') -eq 'idle-queue' -and @(Get-TestDrivers 'alpha').Count -eq 1) "alpha=$(Get-State 'alpha')"
    Set-Stub 'alpha' @{ sleepSeconds = 4; exitCode = 0; rewriteHandoff = $true; declareIdle = $false }
    New-Item -ItemType File -Force (Join-Path $tools 'otto\alpha\WAKE') | Out-Null
    $ok = Wait-Until { (Runs 'alpha') -gt $runsAtIdle } 30
    Check 'idle queue: a WAKE file starts the next session' $ok "runs now $(Runs 'alpha')"

    # ---- 9. one category can be stopped alone --------------------------------------------------------------------
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl off -Category beta | Out-Null
    $ok = Wait-Until { @(Get-TestDrivers 'beta').Count -eq 0 -and (Get-State 'beta') -eq 'stopped-category' } 45
    Check 'category stop: that driver exits by itself, even out of a 30 min wait' ($ok -and (Get-DriverState 'beta').exitReason -eq 'category-stop-marker') "beta=$(Get-State 'beta') reason=$((Get-DriverState 'beta').exitReason)"
    Check 'category stop: the other category keeps running' (@(Get-TestDrivers 'alpha').Count -eq 1) ''
    Start-Sleep -Seconds 8
    Check 'category stop: supervisor does not relaunch it' (@(Get-TestDrivers 'beta').Count -eq 0) ''

    # ---- 10. a worker session cannot turn anything on ------------------------------------------------------------
    $env:OTTO_LOOP = '1'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl on -Category beta | Out-Null
    $code = $LASTEXITCODE
    $env:OTTO_LOOP = $null
    Check 'worker session: "on" refused, marker untouched' ($code -eq 3 -and (Test-Path (Join-Path $tools 'OTTO_STOP_beta'))) "exit=$code"

    # ---- 11. global off: graceful, then nothing restarts ---------------------------------------------------------
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl off | Out-Null
    $ok = Wait-Until { @(Get-TestDrivers 'alpha').Count -eq 0 } 45
    [void](Wait-Until { (Get-DriverState 'alpha').state -eq 'exited' } 20)
    Check 'global off: drivers exit by themselves' ($ok -and (Get-DriverState 'alpha').exitReason -eq 'stop-marker') "reason=$((Get-DriverState 'alpha').exitReason)"
    $r = (Runs 'alpha') + (Runs 'beta')
    Start-Sleep -Seconds 10
    [void](Wait-Until { (Get-State 'alpha') -eq 'stopped-global' } 20)
    $dn = @(Get-TestDrivers 'alpha').Count + @(Get-TestDrivers 'beta').Count
    $rn = (Runs 'alpha') + (Runs 'beta')
    Check 'global off: nothing is launched afterwards' ($dn -eq 0 -and $rn -eq $r -and (Get-State 'alpha') -eq 'stopped-global') "alpha=$(Get-State 'alpha') drivers=$dn sessions $r -> $rn"

    # ---- 11b. a stop marker that vanishes without 'on' is put back -----------------------------------------------
    Remove-Item -LiteralPath (Join-Path $tools 'OTTO_STOP') -Force          # "someone" deleted the file by hand
    $ok = Wait-Until { (Test-Path (Join-Path $tools 'OTTO_STOP')) -and (Count-History 'STOP MARKER RESTORED') -ge 1 } 30
    Check 'marker deleted by hand: the supervisor puts it back' $ok "restored lines=$(Count-History 'STOP MARKER RESTORED')"
    Start-Sleep -Seconds 6
    Check 'marker deleted by hand: nothing was launched' ((@(Get-TestDrivers 'alpha').Count + @(Get-TestDrivers 'beta').Count) -eq 0 -and ((Runs 'alpha') + (Runs 'beta')) -eq $r) "sessions $r -> $((Runs 'alpha') + (Runs 'beta'))"
    Check 'marker deleted by hand: the digest says so' (@((Get-Status).problems | Where-Object { $_ -match 'put back' }).Count -ge 1) ''

    # ---- 11c. a worker is known by where it comes from, not by a variable it can clear ---------------------------
    $env:OTTO_LOOP = $null
    $fake = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -Command `"& powershell.exe -NoProfile -ExecutionPolicy Bypass -File '$ctl' on; exit `$LASTEXITCODE  # stands in for otto_loop.ps1`"" -WindowStyle Hidden -PassThru
    [void]$fake.WaitForExit(60000)
    Start-Sleep -Seconds 5
    Check 'worker by ancestry: "on" refused with OTTO_LOOP cleared' ($fake.ExitCode -eq 3 -and (Test-Path (Join-Path $tools 'OTTO_STOP'))) "exit=$($fake.ExitCode)"
    $fake = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -Command `"& powershell.exe -NoProfile -ExecutionPolicy Bypass -File '$ctl' off -Now; exit `$LASTEXITCODE  # stands in for otto_loop.ps1`"" -WindowStyle Hidden -PassThru
    [void]$fake.WaitForExit(60000)
    Check 'worker by ancestry: "off -Now" refused' ($fake.ExitCode -eq 3) "exit=$($fake.ExitCode)"

    # ---- 12. off -Now ends only what it can prove is its own, and is not mistaken for a crash --------------------
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl on -Category beta | Out-Null
    Check 'on -Category: lifts that category only' ((-not (Test-Path (Join-Path $tools 'OTTO_STOP_beta'))) -and (Test-Path (Join-Path $tools 'OTTO_STOP'))) ''
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl on | Out-Null
    [void](Wait-Until { @(Get-TestDrivers 'alpha').Count -eq 1 -and @(Get-TestDrivers 'beta').Count -eq 1 -and (Get-DriverState 'alpha').state -ne 'exited' -and (Get-DriverState 'beta').state -ne 'exited' } 40)
    Check 'on: both categories come back after the stops' (@(Get-TestDrivers 'alpha').Count -eq 1 -and @(Get-TestDrivers 'beta').Count -eq 1) "alpha=$(@(Get-TestDrivers 'alpha').Count) beta=$(@(Get-TestDrivers 'beta').Count)"
    $sz = (Get-Item (Join-Path $T 'Saved\otto_orchestrator\status.json')).Length
    Check 'status.json stays small once cycles exist' ($sz -lt 200KB) "$sz bytes"
    $deadBefore = Count-History 'DRIVER DEAD'
    $bystander = Start-Process powershell.exe -ArgumentList '-NoProfile -Command "Start-Sleep 180"' -WindowStyle Hidden -PassThru
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl off -Now | Out-Null
    $ok = Wait-Until { (@(Get-TestDrivers 'alpha').Count + @(Get-TestDrivers 'beta').Count) -eq 0 } 20
    Check 'off -Now: drivers ended' $ok ''
    Check 'off -Now: an unrelated powershell survives' (-not $bystander.HasExited) "bystander pid $($bystander.Id)"
    Check 'off -Now: recorded as the operator''s stop' ((Get-DriverState 'alpha').exitReason -eq 'operator-ended') "reason=$((Get-DriverState 'alpha').exitReason)"
    Start-Sleep -Seconds 8
    Check 'off -Now: supervisor does not relaunch (marker present)' ((@(Get-TestDrivers 'alpha').Count + @(Get-TestDrivers 'beta').Count) -eq 0) ''
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl on | Out-Null
    $ok = Wait-Until { @(Get-TestDrivers 'alpha').Count -eq 1 -and @(Get-TestDrivers 'beta').Count -eq 1 } 40
    Start-Sleep -Seconds 8
    Check 'off -Now then on: drivers return, no death counted' ($ok -and (Count-History 'DRIVER DEAD') -eq $deadBefore -and -not (Test-Path (Join-Path $T 'Saved\otto_orchestrator\quarantine\alpha.json'))) "DRIVER DEAD lines $deadBefore -> $(Count-History 'DRIVER DEAD')"

    # ---- 12b. a category given without -Category is still only that category -------------------------------------
    $alphaPid = (Get-TestDrivers 'alpha')[0].ProcessId
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl off beta | Out-Null
    $ok = Wait-Until { @(Get-TestDrivers 'beta').Count -eq 0 } 45
    Check '"off beta": stops beta only' ($ok -and (Test-Path (Join-Path $tools 'OTTO_STOP_beta')) -and -not (Test-Path (Join-Path $tools 'OTTO_STOP')) -and @(Get-TestDrivers 'alpha').Count -eq 1 -and (Get-TestDrivers 'alpha')[0].ProcessId -eq $alphaPid) "global marker=$(Test-Path (Join-Path $tools 'OTTO_STOP'))"
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl off beta -Category alpha | Out-Null
    Check 'two different categories in one command: refused, nothing changed' ($LASTEXITCODE -eq 2 -and -not (Test-Path (Join-Path $tools 'OTTO_STOP_alpha'))) "exit=$LASTEXITCODE"
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl on beta | Out-Null
    $ok = Wait-Until { @(Get-TestDrivers 'beta').Count -eq 1 } 40
    Check '"on beta": brings beta back' ($ok -and -not (Test-Path (Join-Path $tools 'OTTO_STOP_beta'))) ''
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl off -Now | Out-Null
    [void](Wait-Until { (@(Get-TestDrivers 'alpha').Count + @(Get-TestDrivers 'beta').Count) -eq 0 } 20)
    Stop-Process -Id $bystander.Id -Force -ErrorAction SilentlyContinue

    # ---- 13. the supervisor stops on its own marker and leaves a history -----------------------------------------
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ctl supervisor-stop | Out-Null
    $ok = Wait-Until { @(Get-TestSupervisors).Count -eq 0 } 30
    Check 'supervisor-stop: supervisor exits' $ok "supervisors=$(@(Get-TestSupervisors).Count)"
    $hist = @(Get-ChildItem (Join-Path $T 'Saved\otto_orchestrator\history') -Filter '*.md' -ErrorAction SilentlyContinue)
    $lines = if ($hist.Count) { @(Get-Content ($hist | Where-Object { $_.Name -notmatch 'digest' } | Select-Object -First 1).FullName).Count } else { 0 }
    Check 'history: transitions were recorded' ($lines -ge 10) "history lines=$lines digests=$(@($hist | Where-Object { $_.Name -match 'digest' }).Count)"
    Check 'digest: written' (Test-Path (Join-Path $T 'Saved\otto_orchestrator_status.md')) ''
    # an intentional supervisor stop outranks every way of starting it, and leaves no noise behind
    $hl = @(Get-HistoryText).Count
    $q = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$sup`"" -WindowStyle Hidden -PassThru
    $exited = $q.WaitForExit(20000)
    Check 'supervisor stop marker: a start attempt exits at once, silently' ($exited -and $q.ExitCode -eq 0 -and @(Get-HistoryText).Count -eq $hl -and @(Get-TestSupervisors).Count -eq 0) "history lines $hl -> $(@(Get-HistoryText).Count)"
} finally {
    # end anything this test started, by pid, and only if its command line names the throwaway root
    New-Item -ItemType File -Force (Join-Path $tools 'OTTO_STOP'), (Join-Path $tools 'OTTO_SUPERVISOR_STOP') | Out-Null
    Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($T) -and $_.ProcessId -ne $PID -and $_.Name -match '^(powershell|pwsh|python[\d\.]*)\.exe$' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
$fail = @($results | Where-Object { $_.Result -eq 'FAIL' }).Count
$report = ($results | Format-Table -AutoSize -Wrap | Out-String -Width 220)
$summary = "otto_supervisor_test: $($results.Count - $fail) passed, $fail failed  ($((Get-Date).ToString('s')))"
Write-Host ''
Write-Host $summary
$ev = Join-Path $realRoot 'Saved\otto_orchestrator\evidence'
New-Item -ItemType Directory -Force $ev | Out-Null
$out = Join-Path $ev ("supervisor_test_" + (Get-Date -Format 'yyyy-MM-dd_HHmm') + '.txt')
Set-Content -Path $out -Value @($summary, '', $report, '', '--- history written by the test operation ---') -Encoding utf8
Get-ChildItem (Join-Path $T 'Saved\otto_orchestrator\history') -Filter '*.md' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch 'digest' } | ForEach-Object { Add-Content -Path $out -Value (Get-Content $_.FullName) -Encoding utf8 }
Write-Host "Report: $out"
if (-not $Keep) { Remove-Item $T -Recurse -Force -ErrorAction SilentlyContinue } else { Write-Host "Kept: $T" }
exit $(if ($fail) { 1 } else { 0 })
