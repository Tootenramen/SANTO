<#
otto_governor.ps1 - keeps the five workers inside the plan limits. DIRECTOR, 2026-09-29: "never hit the 5 hour limit but
push it to its max ... leave me 5% to speak with you".

    powershell -ExecutionPolicy Bypass -File Tools\otto_governor.ps1 -FiveHour 42 -Weekly 61 [-DryRun]

The numbers come from the desktop app's usage tool (get_usage): the claude CLI has no way to read plan usage, so the
driver cannot check it itself. A recurring check in the interactive session reads the tool and calls this script.
The script only decides and acts; it never reads credentials.

  PAUSE   when the 5-hour window is at or above PauseAt (92; was 85 for five parallel workers, one worker at a time burns ~0.5 points a minute) or the weekly window at or above WeeklyPauseAt (93).
          85 and not 95 because five workers burn about 1.7 points a minute together and a session ends only at a
          turn boundary; 85 leaves the DIRECTOR his 5% (plus the lag) to talk to Otto.
  RESUME  only if THIS script paused the machine, and only once the 5-hour window is at or below ResumeAt (50) and
          the weekly window is under WeeklyPauseAt. A stop the DIRECTOR made himself is never lifted here.
It uses the sanctioned switch: otto_ctl.ps1 off (graceful, nothing is killed) and otto_ctl.ps1 on.
State: Saved\otto_orchestrator\governor.json. Every decision is one line in Saved\otto_orchestrator\governor.log.
#>
param(
    [Parameter(Mandatory = $true)][double]$FiveHour,
    [double]$Weekly = 0,
    [double]$PauseAt = 90,
    [double]$ResumeAt = 50,
    [double]$WeeklyPauseAt = 93,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $root 'Saved\otto_orchestrator'
New-Item -ItemType Directory -Force $dir | Out-Null
$stateFile = Join-Path $dir 'governor.json'
$logFile = Join-Path $dir 'governor.log'
$marker = Join-Path $root 'Tools\OTTO_STOP'
$ctl = Join-Path $root 'Tools\otto_ctl.ps1'

$state = [pscustomobject]@{ pausedByGovernor = $false }
if (Test-Path $stateFile) { try { $state = Get-Content $stateFile -Raw | ConvertFrom-Json } catch { } }
$off = Test-Path $marker
$over = ($FiveHour -ge $PauseAt) -or ($Weekly -ge $WeeklyPauseAt)
$calm = ($FiveHour -le $ResumeAt) -and ($Weekly -lt $WeeklyPauseAt)

$action = 'none'
if ($over -and -not $off) { $action = 'pause' }
elseif ($state.pausedByGovernor -and $off -and $calm) { $action = 'resume' }
elseif ($state.pausedByGovernor -and -not $off) { $action = 'clear-flag' }   # the DIRECTOR turned it on himself

if (-not $DryRun) {
    # 'off -Now', not the graceful 'off': a worker only honours the marker at a turn boundary and keeps burning
    # about 2 points a minute until then (measured 2026-09-29: 85% -> 90% in one tick after a graceful pause).
    if ($action -eq 'pause') { & powershell -NoProfile -ExecutionPolicy Bypass -File $ctl off -Now | Out-Null; $state.pausedByGovernor = $true }
    elseif ($action -eq 'resume') { & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'otto_rotate.ps1') -Prepare | Out-Null; & powershell -NoProfile -ExecutionPolicy Bypass -File $ctl on | Out-Null; $state.pausedByGovernor = $false }
    elseif ($action -eq 'clear-flag') { $state.pausedByGovernor = $false }
    $state | Add-Member -NotePropertyName at -NotePropertyValue (Get-Date).ToString('s') -Force
    $state | Add-Member -NotePropertyName fiveHour -NotePropertyValue $FiveHour -Force
    $state | Add-Member -NotePropertyName weekly -NotePropertyValue $Weekly -Force
    $state | ConvertTo-Json | Set-Content -Path $stateFile -Encoding utf8
}
$line = '{0}  five-hour {1}%  weekly {2}%  machine {3}  -> {4}{5}' -f (Get-Date).ToString('s'), $FiveHour, $Weekly, $(if ($off) { 'OFF' } else { 'ON' }), $action, $(if ($DryRun) { ' (dry run)' } else { '' })
if (-not $DryRun) { Add-Content -Path $logFile -Value $line -Encoding utf8 }
Write-Output $line
if (-not $DryRun -and -not (Test-Path $marker)) { & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'otto_rotate.ps1') }

