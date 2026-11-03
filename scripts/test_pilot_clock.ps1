$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'pilot_clock.ps1')
$valid = @('Tracking time.windows.com [example].','Collecting 3 samples.',
    '09:21:49, -00.8206918s','09:21:51, -00.8126721s','09:21:53, -00.8199802s')
$samples = @(ConvertFrom-PilotClockSamples -Lines $valid -ExitCode 0)
if ($samples.Count -ne 3 -or $samples[0].offset_seconds -ne -0.8206918) { throw 'Successful negative-zero offset parsing failed' }
$localized = @('En-tete localise','09:21:49, +00,1000000s','09:21:51; -00,5000000s','9:21:53 AM, +01.0000000s')
if (@(ConvertFrom-PilotClockSamples -Lines $localized -ExitCode 0).Count -ne 3) { throw 'Locale parsing failed' }
function Assert-Rejected([string]$Name,[string[]]$Lines,[int]$Code=0) {
    $rejected=$false
    try { ConvertFrom-PilotClockSamples -Lines $Lines -ExitCode $Code | Out-Null } catch { $rejected=$true }
    if (-not $rejected) { throw "Fixture should reject: $Name" }
}
Assert-Rejected 'exit error' $valid 1
Assert-Rejected 'source error' @('09:21:49, error: 0x800705B4')
Assert-Rejected 'insufficient' @('09:21:49, -00.1s','09:21:51, +00.1s')
Assert-Rejected 'malformed sample' @('09:21:49, +00.1s garbage','09:21:51, +00.1s','09:21:53, +00.1s')
Assert-Rejected 'offset over limit' @('09:21:49, -01.0000001s','09:21:51, +00.1s','09:21:53, +00.1s')
Assert-Rejected 'unsigned ambiguous' @('09:21:49, 00.1s','09:21:51, +00.1s','09:21:53, +00.1s')
# Exercise durable observations through a mocked native-command boundary too.
$fixtureRoot=Join-Path (Split-Path $PSScriptRoot -Parent) ('reports\executions\clock-fixtures\'+[guid]::NewGuid().ToString('N'))
$script:fixtureLines=$valid
function w32tm.exe { $global:LASTEXITCODE=0; return $script:fixtureLines }
$due='2026-11-04T15:41:00+00:00'
$observed=Test-PilotClock -Directory (Join-Path $fixtureRoot 'valid') -ScheduledFor $due
if ($observed.status -ne 'verified_within_tolerance' -or -not $observed.received_at -or $observed.samples.Count -ne 3) { throw 'Successful clock receipt missing' }
$script:fixtureLines=@('09:21:49, +01.2s','09:21:51, +00.1s','09:21:53, +00.1s')
$blocked=$false
try { Test-PilotClock -Directory (Join-Path $fixtureRoot 'limit') -ScheduledFor $due | Out-Null } catch { $blocked=$true }
$failed=Get-Content -LiteralPath (Get-ChildItem (Join-Path $fixtureRoot 'limit') -File | Select-Object -First 1).FullName -Raw | ConvertFrom-Json
if (-not $blocked -or $failed.status -ne 'unavailable' -or $failed.samples[0].offset_seconds -ne 1.2) { throw 'Rejected clock offsets were not retained' }
Remove-Item Function:\w32tm.exe
Write-Output '10 clock fixture checks passed (8 parser, 2 mocked persistence); no network requests.'
