# Pull alerts from YOUR OWN CrowdStrike account into your running SANTO. Everything secret is typed at a hidden prompt,
# kept only in this window's memory for as long as it runs, and never written to disk or printed.
# Built from public docs. Not tested against CrowdStrike.
param(
    [Parameter(Mandatory)][string]$HookId,
    [string]$BaseUrl = 'https://api.crowdstrike.com',
    [switch]$Once
)
function Read-Hidden([string]$ask) {
    $s = Read-Host -Prompt $ask -AsSecureString
    $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}
$app = Split-Path -Parent $PSScriptRoot
try {
    $env:FALCON_CLIENT_ID = Read-Hidden 'CrowdStrike API client ID'
    $env:FALCON_CLIENT_SECRET = Read-Hidden 'CrowdStrike API client secret'
    $env:SANTO_HOOK_SECRET = Read-Hidden 'SANTO hook secret'
    $more = @(); if ($Once) { $more += '--once' }
    Push-Location $app
    node --disable-warning=ExperimentalWarning scripts/crowdstrike_pull.ts --hook "http://127.0.0.1:4781/hook/$HookId" --base-url $BaseUrl @more
} finally {
    Pop-Location -ErrorAction SilentlyContinue
    Remove-Item Env:FALCON_CLIENT_ID, Env:FALCON_CLIENT_SECRET, Env:SANTO_HOOK_SECRET -ErrorAction SilentlyContinue
}
