# Offline checks for host schedule helpers: Eastern slot resolution across
# daylight saving, local trigger boundaries and credential format checks.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'host_common.ps1')
function Assert-Equal($Actual, $Expected, [string]$Name) { if ($Actual -cne $Expected) { throw "${Name}: expected $Expected, got $Actual" } }
$at = { param($s) [DateTimeOffset]::Parse($s, [Globalization.CultureInfo]::InvariantCulture) }
Assert-Equal (Resolve-HostSlot '10:41' (& $at '2026-11-07T15:41:30Z')) '2026-11-07T15:41:00+00:00' 'EST morning'
Assert-Equal (Resolve-HostSlot '18:41' (& $at '2026-11-07T23:59:00Z')) '2026-11-07T23:41:00+00:00' 'EST evening'
# 03:00 UTC is still the previous Eastern day
Assert-Equal (Resolve-HostSlot '18:41' (& $at '2026-11-08T03:00:00Z')) '2026-11-07T23:41:00+00:00' 'Eastern date, not UTC date'
Assert-Equal (Resolve-HostSlot '17:17' (& $at '2027-06-01T21:20:00Z')) '2027-06-01T21:17:00+00:00' 'EDT'
Assert-Equal (Resolve-HostSlot '10:41' (& $at '2027-03-14T14:45:00Z')) '2027-03-14T14:41:00+00:00' 'DST start day'
$refused = $false; try { Resolve-HostSlot '10:42' | Out-Null } catch { $refused = $true }
if (-not $refused) { throw 'Non-slot time accepted' }
Assert-Equal (ConvertTo-HostLocalBoundary '2026-12-07T00:00:00-05:00') '2026-12-07T00:00:00' 'local end boundary'
Assert-Equal (ConvertTo-HostLocalBoundary '2026-12-07T05:00:00Z') '2026-12-07T00:00:00' 'UTC end boundary'
if (-not (Test-HostSecretFormat 'ODDS_API_KEY' ('a' * 32))) { throw 'odds format' }
if (Test-HostSecretFormat 'ODDS_API_KEY' 'not-a-key') { throw 'bad odds format accepted' }
if (-not (Test-HostSecretFormat 'GH_TOKEN' 'github_pat_11ABCDEF_xyz')) { throw 'pat format' }
if (Test-HostSecretFormat 'GH_TOKEN' 'gho_classicOAuthToken') { throw 'broad OAuth token accepted' }
if (-not (Test-HostSecretFormat 'HOOPSEDGE_INGEST_TOKEN' ('A1_-' * 11))) { throw 'ingest format' }
if (Test-HostSecretFormat 'HOOPSEDGE_INGEST_TOKEN' 'short') { throw 'short ingest token accepted' }
Assert-Equal (Get-HostTaskName '17:17') 'HoopsEdge-Daily-1717' 'task name'
Write-Output 'host_common checks passed'
