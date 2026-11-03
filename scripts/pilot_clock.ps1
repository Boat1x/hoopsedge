# Read-only clock verification. No service start, resync or clock modification.
function ConvertFrom-PilotClockSamples {
    param([string[]]$Lines, [int]$ExitCode, [int]$RequiredSamples = 3, [double]$MaximumOffsetSeconds = 1.0)
    if ($ExitCode -ne 0) { throw 'Clock probe failed; no slot execution permitted' }
    $samples = @()
    foreach ($line in $Lines) {
        if ($line -match '0x[0-9a-fA-F]{8}') { throw 'Clock probe reported an error; no slot execution permitted' }
        # w32tm localizes its preamble and decimal separator. Only complete sample
        # rows are accepted; do not parse a number out of an error or header.
        if ($line -match '^\s*\d{1,2}:\d{2}:\d{2}.*[,;]') {
            if ($line -notmatch '^\s*(?<label>\d{1,2}:\d{2}:\d{2}(?:\s*[aApP][mM])?)\s*[,;]\s*(?<offset>[+-]\d+(?:[.,]\d+)?)s\s*$') {
                throw 'Malformed clock sample; no slot execution permitted'
            }
            $offset = [double]::Parse($Matches.offset.Replace(',','.'), [Globalization.CultureInfo]::InvariantCulture)
            if ([double]::IsNaN($offset) -or [double]::IsInfinity($offset) -or [Math]::Abs($offset) -gt $MaximumOffsetSeconds) {
                throw 'Clock offset exceeds one second; no slot execution permitted'
            }
            $samples += [pscustomobject]@{local_time_label=$Matches.label;offset_seconds=$offset}
        }
    }
    if ($samples.Count -ne $RequiredSamples) { throw 'Three complete clock samples required; no slot execution permitted' }
    return $samples
}

function Test-PilotClock {
    param([Parameter(Mandatory=$true)][string]$Directory, [Parameter(Mandatory=$true)][string]$ScheduledFor)
    New-Item -ItemType Directory -Path $Directory -Force | Out-Null
    $started = [DateTimeOffset]::UtcNow
    $observation = [ordered]@{source='time.windows.com';method='w32tm /stripchart /samples:3 /dataonly';scheduled_for=$ScheduledFor;
        requested_at=$started.ToString('o');received_at=$null;status='unavailable';samples=@();maximum_absolute_offset_seconds=1.0}
    try {
        $lines = @(& w32tm.exe /stripchart /computer:time.windows.com /samples:3 /dataonly 2>&1 | ForEach-Object { $_.ToString() })
        $exitCode = $LASTEXITCODE
        $observation.received_at = [DateTimeOffset]::UtcNow.ToString('o')
        $observation.samples = @(ConvertFrom-PilotClockSamples -Lines $lines -ExitCode $exitCode -MaximumOffsetSeconds ([double]::MaxValue))
        if (@($observation.samples | Where-Object { [Math]::Abs($_.offset_seconds) -gt 1.0 }).Count) { throw 'Clock offset exceeds tolerance' }
        $observation.status = 'verified_within_tolerance'
    } catch {
        $observation.received_at = [DateTimeOffset]::UtcNow.ToString('o')
        # Fixed local diagnostic only: no command output or environment secrets.
        $observation.error = 'Clock verification unavailable, malformed, incomplete or outside one-second tolerance; slot blocked.'
    }
    $name = 'clock-' + $started.UtcDateTime.ToString('yyyyMMddTHHmmssfffffffZ') + '.json'
    $path = Join-Path $Directory $name
    # Separate immutable observation for each attempt, before any slot claim.
    if (Test-Path -LiteralPath $path) { throw 'Clock observation already exists' }
    [System.IO.File]::WriteAllText($path, ($observation | ConvertTo-Json -Depth 6))
    if ($observation.status -ne 'verified_within_tolerance') { throw $observation.error }
    return [pscustomobject]$observation
}
