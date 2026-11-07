# Shared helpers for the JACOB host schedule (config/execution.json activation).
#
# Credentials live in %USERPROFILE%\.hoopsedge\host, NOT under %LOCALAPPDATA%.
# Packaged desktop apps (MSIX) silently redirect AppData writes into their own
# private LocalCache; that is how the Nov 4 pilot's credentials ended up where
# Task Scheduler could not see them. The user profile root is not redirected.

$script:HostSlots = @('10:41', '17:17', '18:41')

function Get-HostConfig([string]$RepoRoot) {
    return Get-Content -LiteralPath (Join-Path $RepoRoot 'config\execution.json') -Raw | ConvertFrom-Json
}

function Get-HostPrivateRoot {
    return Join-Path $env:USERPROFILE '.hoopsedge\host'
}

function Assert-HostPrincipal($Config) {
    $a = $Config.activation
    if (-not $a -or -not $a.host -or -not $a.user) { throw 'Host execution is not approved in config/execution.json' }
    $expected = "$($a.host)\$($a.user)"
    if ([Environment]::MachineName -ine $a.host -or [System.Security.Principal.WindowsIdentity]::GetCurrent().Name -ine $expected) {
        throw "Unapproved host principal; expected $expected"
    }
}

function Get-EasternZone {
    return [TimeZoneInfo]::FindSystemTimeZoneById('Eastern Standard Time')
}

# The UTC instant of today's (Eastern) slot, e.g. '10:41' -> 2026-11-07T15:41:00+00:00.
function Resolve-HostSlot([string]$Slot, [DateTimeOffset]$Now = [DateTimeOffset]::UtcNow) {
    if ($Slot -notin $script:HostSlots) { throw "Not an existing Eastern slot: $Slot" }
    $zone = Get-EasternZone
    $today = [TimeZoneInfo]::ConvertTime($Now, $zone).Date
    $hour, $minute = $Slot.Split(':') | ForEach-Object { [int]$_ }
    $local = [DateTime]::new($today.Year, $today.Month, $today.Day, $hour, $minute, 0, [DateTimeKind]::Unspecified)
    $due = [DateTimeOffset]::new($local, $zone.GetUtcOffset($local))
    return $due.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'+00:00'", [Globalization.CultureInfo]::InvariantCulture)
}

# Task Scheduler boundaries are local wall-clock times; this host runs on Eastern time.
function ConvertTo-HostLocalBoundary([string]$Instant) {
    $local = [TimeZoneInfo]::ConvertTime([DateTimeOffset]::Parse($Instant, [Globalization.CultureInfo]::InvariantCulture), (Get-EasternZone))
    return $local.ToString("yyyy-MM-dd'T'HH:mm:ss", [Globalization.CultureInfo]::InvariantCulture)
}

function Read-HostSecret([string]$Name) {
    $path = Join-Path (Get-HostPrivateRoot) "$Name.dpapi"
    if (-not (Test-Path -LiteralPath $path)) { throw "Credential $Name is not stored for this Windows user" }
    # ConvertFrom-SecureString ciphertext is bound by DPAPI to this Windows user.
    $secure = ConvertTo-SecureString ((Get-Content -LiteralPath $path -Raw).Trim())
    return [System.Net.NetworkCredential]::new('', $secure).Password
}

function Test-HostSecretFormat([string]$Name, [string]$Value) {
    if ([string]::IsNullOrWhiteSpace($Value)) { return $false }
    switch ($Name) {
        'ODDS_API_KEY' { return $Value -match '^[a-f0-9]{32}$' }
        'GH_TOKEN' { return $Value -match '^github_pat_[A-Za-z0-9_]+$' }
        'HOOPSEDGE_INGEST_TOKEN' { return $Value.Length -ge 32 -and $Value -match '^[A-Za-z0-9_-]+$' }
    }
    return $false
}

function Get-HostTaskName([string]$Slot) { return 'HoopsEdge-Daily-' + ($Slot -replace ':', '') }
