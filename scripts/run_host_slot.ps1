# One approved decision slot on the JACOB host, started by Windows Task Scheduler.
#   -Slot 10:41|17:17|18:41   today's Eastern slot (what the daily tasks pass)
#   -ScheduledFor <UTC>       an exact slot instead (manual recovery)
#   -Preflight                verify credentials/clock/checkout from the scheduler
#                             context; never runs the pipeline or a provider call
# All safeguards live in scripts/run_decision_slot.py and config/execution.json:
# one claim per slot, no automatic retry, durable credit reservations, cutoffs.
param(
    [ValidateSet('10:41', '17:17', '18:41')][string]$Slot,
    [string]$ScheduledFor,
    [switch]$Preflight
)
$dispatchAt = [DateTimeOffset]::UtcNow.ToString('o')
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'host_common.ps1')
. (Join-Path $PSScriptRoot 'pilot_clock.ps1')

# A transcript BEFORE any check, so a failure such as missing credentials is
# visible afterwards (the Nov 4 pilot failed silently at exactly this point).
$logDirectory = Join-Path $repoRoot 'reports\executions\host-daily'
New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
$label = if ($Preflight) { 'preflight' } elseif ($Slot) { $Slot -replace ':', '' } else { 'manual' }
$stamp = [DateTimeOffset]::UtcNow.ToString('yyyyMMddTHHmmssZ')
Start-Transcript -LiteralPath (Join-Path $logDirectory "launcher-$stamp-$label.log") | Out-Null
$mutex = $null
try {
    $config = Get-HostConfig $repoRoot
    Assert-HostPrincipal $config
    $privateRoot = Get-HostPrivateRoot
    $end = [DateTimeOffset]::Parse($config.activation.end)
    if ([DateTimeOffset]::UtcNow -ge $end) { throw 'Host schedule approval expired' }
    if ($config.postcompute_recheck) { throw 'Postcompute source collection is not approved for the host schedule' }

    $commit = (& git -C $repoRoot rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read the checked-out commit' }
    if (& git -C $repoRoot status --porcelain --untracked-files=no) { throw 'Tracked checkout is dirty; the worker requires committed source' }
    $python = Join-Path $repoRoot '.venv\Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $python)) { throw 'Project virtual environment is missing' }

    if ($Preflight) {
        $secrets = [ordered]@{}
        foreach ($name in @('ODDS_API_KEY', 'GH_TOKEN', 'HOOPSEDGE_INGEST_TOKEN')) {
            $value = $null
            try { $value = Read-HostSecret $name } catch { }
            $secrets[$name] = [bool](Test-HostSecretFormat $name $value)
            $value = $null
        }
        # Free GitHub metadata read with the repository-scoped token (no provider call).
        $github = 'not checked'
        if ($secrets['GH_TOKEN']) {
            $token = Read-HostSecret 'GH_TOKEN'
            try {
                $repo = Invoke-RestMethod -Uri 'https://api.github.com/repos/Boat1x/hoopsedge' -Headers @{ Authorization = "Bearer $token"; 'User-Agent' = 'hoopsedge-host' }
                $github = if ($repo.permissions.push) { 'contents write' } else { 'read only' }
            } catch { $github = 'request failed' }
            $token = $null
        }
        $clock = $null
        try { $clock = Test-PilotClock -Directory (Join-Path $logDirectory 'clock') -ScheduledFor ([DateTimeOffset]::UtcNow.ToString('o')) } catch { }
        $result = [ordered]@{
            classification = 'Host scheduler-context preflight; no pipeline or provider request'
            checked_at = [DateTimeOffset]::UtcNow.ToString('o')
            commit = $commit
            private_root = $privateRoot
            credentials_readable = $secrets
            github_token = $github
            clock = if ($clock) { $clock.status } else { 'failed' }
            ok = (-not ($secrets.Values -contains $false)) -and $github -eq 'contents write' -and [bool]$clock
        }
        New-Item -ItemType Directory -Path $privateRoot -Force | Out-Null
        $result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $privateRoot 'preflight.json') -Encoding utf8
        $result | ConvertTo-Json -Depth 5
        return
    }

    if ($ScheduledFor) { $due = $ScheduledFor }
    elseif ($Slot) { $due = Resolve-HostSlot $Slot }
    else { throw 'Pass -Slot or -ScheduledFor' }
    Write-Output "Slot $label due $due; dispatched $dispatchAt; commit $commit"

    # Root commissioning writes this only after preflight, credentials and the
    # pushed commit are verified. It contains no credentials and authorizes nothing extra.
    $readyPath = Join-Path $privateRoot 'readiness.json'
    if (-not (Test-Path -LiteralPath $readyPath)) { throw "Host readiness missing at $readyPath" }
    $ready = Get-Content -LiteralPath $readyPath -Raw | ConvertFrom-Json
    if ($ready.deployed_commit -cne $commit -or -not $ready.prerequisites_verified -or $ready.github_token_repository -cne 'Boat1x/hoopsedge') { throw 'Host readiness absent or outdated for this commit; rerun host_schedule.ps1 -Action Activate' }
    if ([DateTimeOffset]::Parse($ready.expires_at) -gt $end -or [DateTimeOffset]::UtcNow -ge [DateTimeOffset]::Parse($ready.expires_at)) { throw 'Host readiness expired or exceeds approval' }

    # Catch-up starts (after sleep or power-off) can land together; run one at a time.
    $mutex = [System.Threading.Mutex]::new($false, 'Local\HoopsEdgeHostSlot')
    if (-not $mutex.WaitOne([TimeSpan]::FromMinutes(90))) { $mutex = $null; throw 'Another slot is still running; not starting a second pipeline' }

    Test-PilotClock -Directory (Join-Path $logDirectory 'clock') -ScheduledFor $due | Out-Null
    try {
        $env:ODDS_API_KEY = Read-HostSecret 'ODDS_API_KEY'
        $env:HOOPSEDGE_INGEST_TOKEN = Read-HostSecret 'HOOPSEDGE_INGEST_TOKEN'
        # The interactive gh login is broader than this repository; never fall back to it.
        $env:GH_TOKEN = Read-HostSecret 'GH_TOKEN'
        foreach ($name in @('ODDS_API_KEY', 'GH_TOKEN', 'HOOPSEDGE_INGEST_TOKEN')) {
            if (-not (Test-HostSecretFormat $name ([Environment]::GetEnvironmentVariable($name)))) { throw "Stored $name has an unexpected format" }
        }
        $env:HOOPSEDGE_HOME = $repoRoot
        Set-Location -LiteralPath $repoRoot
        $workerLog = Join-Path $logDirectory "worker-$stamp-$label.log"
        # Windows PowerShell turns native stderr into errors; collect it without stopping.
        $ErrorActionPreference = 'Continue'
        & $python -X utf8 scripts/run_decision_slot.py --origin host --scheduled-for $due --dispatched-at $dispatchAt 2>&1 |
            ForEach-Object { "$_" } | Out-File -LiteralPath $workerLog -Encoding utf8 -Append
        $code = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        Write-Output "Worker exit $code; log $workerLog"
        if ($code -ne 0) { throw "Decision worker failed (exit $code); no automatic retry" }
    } finally {
        foreach ($name in @('ODDS_API_KEY', 'HOOPSEDGE_INGEST_TOKEN', 'GH_TOKEN')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
    }
} finally {
    if ($mutex) { $mutex.ReleaseMutex(); $mutex.Dispose() }
    Stop-Transcript | Out-Null
}
