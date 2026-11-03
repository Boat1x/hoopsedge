param([Parameter(Mandatory=$true)][string]$ScheduledFor)
$dispatchAt = [DateTimeOffset]::UtcNow.ToString('o')
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$privateRoot = Join-Path $env:LOCALAPPDATA 'HoopsEdge\pilot-2026-11-04'
$config = Get-Content -LiteralPath (Join-Path $repoRoot 'config\execution.json') -Raw | ConvertFrom-Json
if ([Environment]::MachineName -ine 'JACOB' -or [System.Security.Principal.WindowsIdentity]::GetCurrent().Name -ine 'JACOB\Novas') { throw 'Unapproved pilot principal' }
if ([DateTimeOffset]::UtcNow -ge [DateTimeOffset]::Parse($config.activation.end)) { throw 'Pilot authorization expired' }
if ($ScheduledFor -notin $config.activation.scheduled_slots) { throw 'Unapproved pilot slot' }
# Root commissioning writes this only after deployed code, clock and credentials
# have been verified. It contains no credentials and never authorizes extra slots.
$ready = Get-Content -LiteralPath (Join-Path $privateRoot 'readiness.json') -Raw | ConvertFrom-Json
$commit = (& git -C $repoRoot rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $ready.deployed_commit -cne $commit -or -not $ready.prerequisites_verified -or $ready.github_token_repository -cne 'Boat1x/hoopsedge') { throw 'Host commissioning readiness absent or outdated' }
if ([DateTimeOffset]::Parse($ready.expires_at) -gt [DateTimeOffset]::Parse($config.activation.end) -or [DateTimeOffset]::UtcNow -ge [DateTimeOffset]::Parse($ready.expires_at)) { throw 'Host readiness expired or exceeds approval' }
. (Join-Path $PSScriptRoot 'pilot_clock.ps1')
$clockDirectory = Join-Path $repoRoot 'reports\executions\host-pilot-2026-11-04'
$clockObservation = Test-PilotClock -Directory $clockDirectory -ScheduledFor $ScheduledFor
function Read-PrivateSecret([string]$name) {
    # ConvertFrom-SecureString ciphertext is bound by DPAPI to this Windows user.
    $ciphertext = (Get-Content -LiteralPath (Join-Path $privateRoot "$name.dpapi") -Raw).Trim()
    $secure = ConvertTo-SecureString $ciphertext
    return [System.Net.NetworkCredential]::new('', $secure).Password
}
try {
    $env:ODDS_API_KEY = Read-PrivateSecret 'ODDS_API_KEY'
    $env:HOOPSEDGE_INGEST_TOKEN = Read-PrivateSecret 'HOOPSEDGE_INGEST_TOKEN'
    # The interactive gh login is broader than this pilot's repo-specific scope.
    # Never silently fall back to that keyring credential.
    $env:GH_TOKEN = Read-PrivateSecret 'GH_TOKEN'
    if (-not $env:GH_TOKEN) { throw 'Repository-specific GitHub credential unavailable' }
    $env:HOOPSEDGE_HOME = $repoRoot
    Set-Location -LiteralPath $repoRoot
    & (Join-Path $repoRoot '.venv\Scripts\python.exe') -X utf8 scripts/run_decision_slot.py --origin host --scheduled-for $ScheduledFor --dispatched-at $dispatchAt
    if ($LASTEXITCODE -ne 0) { throw "Decision worker failed (exit $LASTEXITCODE); no automatic retry" }
} finally {
    foreach ($name in @('ODDS_API_KEY','HOOPSEDGE_INGEST_TOKEN','GH_TOKEN')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
}
