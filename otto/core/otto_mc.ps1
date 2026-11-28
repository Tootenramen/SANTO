<#
otto_mc.ps1 - OTTO MISSION CONTROL: a BBS-style console dashboard for the session loop. 2026-09-25.

Run it in its own window and leave it up:
    powershell -ExecutionPolicy Bypass -File Tools\otto_mc.ps1
    powershell -ExecutionPolicy Bypass -File Tools\otto_mc.ps1 -Once      # one frame, then exit (for tests)
    powershell -ExecutionPolicy Bypass -File Tools\otto_mc.ps1 -Lines 30  # taller live feed

Every second it redraws:
  - the banner, the cycle number and session id (claude --resume <id> reopens the chat),
  - CONTEXT: a bar from the session transcript size (bytes / 647,000 = %, the calibration in otto_stop_hook.py),
    the phase it implies (WORK <80 / VERIFY 80-95 / HANDOFF >=95) and the hook's block count,
  - MACHINE: watched app / build / claude processes, the PROJECT locks, the newest git commit and dirty files,
  - LIVE FEED: the last N lines of Saved\otto_sessions\LIVE.md (Otto's words in white, tool calls in cyan,
    results in grey, verdicts green/red) - the same file the loop's tailer writes line by line,
  - CYCLES: the last three lines of CYCLES.md.
It reads files only. It never talks to Claude or the app. Colours need a console that understands ANSI (Windows
Terminal, or conhost on Windows 10+); without one it still draws in plain text.
#>
param(
    [switch]$Once,
    [int]$Lines = 18,
    [int]$RefreshMs = 1000
)
$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$sess = Join-Path $root 'Saved\otto_sessions'
$live = Join-Path $sess 'LIVE.md'
$cycles = Join-Path $sess 'CYCLES.md'
$hookState = Join-Path $root 'Saved\otto_hook_state.json'
$stopFile = Join-Path $root 'Tools\OTTO_STOP'
$tdir = Join-Path $env:USERPROFILE ('.claude\projects\' + ($root -replace '[:\\ ]', '-').Replace('_', '-'))
$bytesPerPct = 647000.0
if ($env:OTTO_BYTES_PER_PERCENT) { $bytesPerPct = [double]$env:OTTO_BYTES_PER_PERCENT }
$E = [char]27
$RST = "$E[0m"; $DIM = "$E[90m"; $WHT = "$E[97m"; $CYN = "$E[96m"; $GRN = "$E[92m"; $RED = "$E[91m"; $YEL = "$E[93m"; $MAG = "$E[95m"; $BLU = "$E[94m"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$W = 118
try { if ($Host.UI.RawUI.WindowSize.Width -gt 60) { $W = [Math]::Min(160, $Host.UI.RawUI.WindowSize.Width - 1) } } catch {}

function Pad([string]$s, [int]$n) { if ($s.Length -ge $n) { return $s.Substring(0, $n) } return $s + (' ' * ($n - $s.Length)) }
function Strip([string]$s) { return ($s -replace "$E\[[0-9;]*m", '') }
function Row([string]$text) {
    $plain = Strip $text
    $fill = $W - 4 - $plain.Length
    if ($fill -lt 0) { $text = $text.Substring(0, [Math]::Max(0, $text.Length + $fill)); $fill = 0 }
    return "$BLU║$RST " + $text + (' ' * $fill) + " $BLU║$RST"
}
function Rule([string]$title) {
    if ($title) { $t = "═╡ $title ╞"; return "$BLU╠$t" + ('═' * ($W - 2 - $t.Length)) + "╣$RST" }
    return "$BLU╠" + ('═' * ($W - 2)) + "╣$RST"
}
$banner = @(
' ██████╗███████╗ ██████╗███████╗██╗     ██╗ █████╗     ███╗   ███╗ ██████╗',
'██╔════╝██╔════╝██╔════╝██╔════╝██║     ██║██╔══██╗    ████╗ ████║██╔════╝',
'██║     █████╗  ██║     █████╗  ██║     ██║███████║    ██╔████╔██║██║     ',
'██║     ██╔══╝  ██║     ██╔══╝  ██║     ██║██╔══██║    ██║╚██╔╝██║██║     ',
'╚██████╗███████╗╚██████╗███████╗███████╗██║██║  ██║    ██║ ╚═╝ ██║╚██████╗',
' ╚═════╝╚══════╝ ╚═════╝╚══════╝╚══════╝╚═╝╚═╝  ╚═╝    ╚═╝     ╚═╝ ╚═════╝'
)

function Frame {
    $out = New-Object System.Collections.Generic.List[string]
    $out.Add("$BLU╔" + ('═' * ($W - 2)) + "╗$RST")
    foreach ($b in $banner) { $out.Add((Row ("$MAG$b$RST"))) }
    $out.Add((Row ("$DIM PROJECT session loop - work to 80%, verify to 95%, hand off, repeat        " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "$RST")))

    # ---- session / context -------------------------------------------------------------------------------------
    $tf = Get-ChildItem (Join-Path $tdir '*.jsonl') | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    $pct = 0.0; $sid = '-'; $age = '-'; $size = 0
    if ($tf) {
        $size = $tf.Length; $pct = $size / $bytesPerPct; $sid = $tf.BaseName
        $age = [int]((Get-Date) - $tf.LastWriteTime).TotalSeconds
    }
    $driver = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'otto_loop' })
    $claudeP = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'claude\.exe" -p' })
    $prof = $null; try { $prof = Get-Content (Join-Path $root 'Tools\otto_profile.json') -Raw -Encoding UTF8 | ConvertFrom-Json } catch { }
    $watch = @(); if ($prof -and $prof.watch_processes) { $watch = @($prof.watch_processes) }
    $label = 'app'; if ($prof -and $prof.watch_label) { $label = [string]$prof.watch_label }
    $ue = @(); foreach ($w in $watch) { $ue += @(Get-Process -Name $w -ErrorAction SilentlyContinue) }
    $bre = ''; if ($prof -and $prof.watch_build_regex) { $bre = [string]$prof.watch_build_regex }
    $build = @(); if ($bre) { $build = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match $bre }) }
    $phase = if ($pct -ge 95) { "${RED}HANDOFF / END${RST}" } elseif ($pct -ge 80) { "${YEL}VERIFY (nightly + soak + stills, then rewrite handoff)${RST}" } else { "${GRN}WORK${RST}" }
    $status = if (Test-Path $stopFile) { "${RED}STOPPED (Tools\OTTO_STOP present)${RST}" } elseif ($claudeP.Count -gt 0) { "${GRN}SESSION RUNNING${RST}" } elseif ($driver.Count -gt 0) { "${YEL}DRIVER UP, between sessions${RST}" } else { "${DIM}idle - no driver${RST}" }
    $cyc = '-'
    if (Test-Path $cycles) { $last = Get-Content $cycles -Tail 1; if ($last -match 'cycle (\d+)') { $cyc = [int]$Matches[1] + $(if ($claudeP.Count -gt 0) { 1 } else { 0 }) } } elseif ($claudeP.Count -gt 0) { $cyc = 1 }
    $out.Add((Rule 'SESSION'))
    $out.Add((Row ("status: $status    cycle: $WHT$cyc$RST    driver: $($driver.Count)    claude -p: $($claudeP.Count)")))
    $out.Add((Row ("session: $CYN$sid$RST   (reopen: claude --resume $sid)")))
    $out.Add((Row ("transcript: $([math]::Round($size/1MB,1)) MB   last write: ${age}s ago")))
    $barW = $W - 30
    $filled = [int][Math]::Min($barW, [Math]::Round($pct / 100.0 * $barW))
    $bar = ''
    for ($i = 0; $i -lt $barW; $i++) {
        $p = $i / $barW * 100
        $c = if ($p -ge 95) { $RED } elseif ($p -ge 80) { $YEL } else { $GRN }
        if ($i -lt $filled) { $bar += "$c█" } else { $bar += "${DIM}░" }
    }
    $bar += $RST
    $out.Add((Row ("context $WHT" + ('{0,5:N1}' -f $pct) + "%$RST " + $bar)))
    $blocks = '-'
    if (Test-Path $hookState) { try { $hs = Get-Content $hookState -Raw | ConvertFrom-Json; if ($hs.session -eq $sid) { $blocks = "$($hs.blocks) (last $($hs.last_pct)% at $($hs.at))" } else { $blocks = '0 this session' } } catch {} }
    $out.Add((Row ("phase: $phase    hook blocks: $blocks")))

    # ---- machine ---------------------------------------------------------------------------------------------------
    $out.Add((Rule 'MACHINE'))
    $lock = ''
    $bashExe = (Get-Command bash.exe -ErrorAction SilentlyContinue).Source
    if (-not $bashExe) { $bashExe = 'C:\Program Files\Git\bin\bash.exe' }
    try { $lock = (& $bashExe -lc "cd '$($root -replace '\\','/' -replace '^C:','/c')' && bash Tools/otto_lock.sh status 2>/dev/null | grep -v '^==' | tr -s ' ' | tr '\n' '|'") } catch {}
    $ueTxt = if ($ue.Count -gt 0) { "${YEL}$label x$($ue.Count)$RST" } else { "${DIM}$label idle$RST" }
    $bTxt = if ($build.Count -gt 0) { "${YEL}BUILD running$RST" } else { "${DIM}no build$RST" }
    $out.Add((Row ("$ueTxt   $bTxt   locks: $DIM$lock$RST")))
    $head = (git -C $root log --oneline -1 2>$null)
    $dirty = @(git -C $root status --short 2>$null)
    $out.Add((Row ("git: $WHT$head$RST")))
    $out.Add((Row ("dirty: " + $(if ($dirty.Count -eq 0) { "${GRN}clean$RST" } else { "${YEL}$($dirty.Count) file(s)$RST " + (($dirty | Select-Object -First 3) -join '  ') }))))

    # ---- live feed -------------------------------------------------------------------------------------------------
    $out.Add((Rule "LIVE FEED  (Saved\otto_sessions\LIVE.md)"))
    $feed = @()
    if (Test-Path $live) { $feed = Get-Content $live -Tail $Lines -Encoding UTF8 }
    if ($feed.Count -eq 0) { $out.Add((Row "${DIM}(no live lines yet)$RST")) }
    foreach ($l in $feed) {
        $c = $DIM
        if ($l -match '\] OTTO:') { $c = $WHT } elseif ($l -match '\] TOOL ') { $c = $CYN } elseif ($l -match 'GREEN') { $c = $GRN } elseif ($l -match 'RED|FAIL|EXCEPTION|error') { $c = $RED } elseif ($l -match 'SESSION |RESULT|=====') { $c = $MAG }
        $out.Add((Row ("$c" + $l + "$RST")))
    }
    for ($k = $feed.Count; $k -lt $Lines; $k++) { $out.Add((Row '')) }

    # ---- cycles ----------------------------------------------------------------------------------------------------
    $out.Add((Rule 'CYCLES'))
    $cl = @(); if (Test-Path $cycles) { $cl = Get-Content $cycles -Tail 3 }
    if ($cl.Count -eq 0) { $out.Add((Row "${DIM}(no completed cycles yet)$RST")) }
    foreach ($l in $cl) { $out.Add((Row ("$DIM$l$RST"))) }
    $out.Add((Row ("${DIM}stop: create Tools\OTTO_STOP   start: powershell -File Tools\otto_loop.ps1   q = quit this screen$RST")))
    $out.Add("$BLU╚" + ('═' * ($W - 2)) + "╝$RST")
    return $out
}

while ($true) {
    $frame = Frame
    try { [Console]::SetCursorPosition(0, 0) } catch { Clear-Host }
    $text = ($frame -join "`n")
    Write-Host $text
    if ($Once) { break }
    if ([Console]::KeyAvailable) { $k = [Console]::ReadKey($true); if ($k.KeyChar -eq 'q') { break } }
    Start-Sleep -Milliseconds $RefreshMs
}
