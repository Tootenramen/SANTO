# CECELIA (formerly CELIA / OTTO) control for SANTO. Same commands as P19's cecelia_ctl.ps1; forwards to otto_ctl.ps1.
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'otto_ctl.ps1') @args
exit $LASTEXITCODE
