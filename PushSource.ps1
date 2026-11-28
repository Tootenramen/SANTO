# Pushes committed SANTO work to the PRIVATE repo, only after checks pass. -Check runs the checks without pushing.
# It refuses when: the repo is not private, the new commits add something shaped like a real key, they contain a
# token saved on this PC, or they add a runtime/credential file. It never commits, never forces.
param([switch]$Check)
$repo = 'C:\Users\gusta\Desktop\SANTO'
$log = Join-Path $env:LOCALAPPDATA 'OttoMissionControl\santo-push.log'
function Write-PushLog($m) { $line = "$((Get-Date).ToString('s'))  $m"; Add-Content $log $line; Write-Host $line }
Set-Location $repo
$vis = gh repo view Tootenramen/SANTO --json visibility -q .visibility
if ($vis -ne 'PRIVATE') { Write-PushLog "REFUSED: repo visibility is '$vis'"; exit 1 }
git fetch -q origin
$ahead = [int](git rev-list --count origin/main..main)
if ($ahead -eq 0) { Write-PushLog 'nothing to push'; exit 0 }
$patch = (git log -p --no-color origin/main..main) -join "`n"
$labase = [Environment]::GetEnvironmentVariable('SANTO_LABASE_TOKEN', 'User')
if ($labase -and $patch.Contains($labase.Trim())) { Write-PushLog 'REFUSED: the saved LABASE token appears in the new commits'; exit 1 }
$bad = @(); $file = ''
foreach ($l in ($patch -split "`n")) {
    if ($l.StartsWith('+++ ')) { $file = $l -replace '^\+\+\+ (b/)?', ''; continue }
    if (-not $l.StartsWith('+')) { continue }
    if ($file -match 'test|fixture|corpus|testdata|templates/|evals/|secretscan') { continue }
    if ($l -cmatch 'sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{20,}|BEGIN [A-Z ]*PRIVATE KEY') { $bad += $file }
}
$files = git log --name-only --diff-filter=AM --format= origin/main..main | Sort-Object -Unique
$bad += @($files | Where-Object { $_ -match '(^|/)(data/|\.env|api\.token$|master\.key$)|\.(sqlite|db)$' })
if ($bad.Count) { Write-PushLog "REFUSED: possible secrets in: $(($bad | Sort-Object -Unique) -join ', ')"; exit 1 }
if ($Check) { Write-PushLog "checks passed, $ahead commit(s) ready"; exit 0 }
git push -q origin main
if ($LASTEXITCODE) { Write-PushLog 'push failed'; exit 1 }
Write-PushLog "pushed $ahead commit(s) to Tootenramen/SANTO (private)"
