# Create the host's publishing (ingest) token locally and print ONLY its SHA-256.
# Register the hash in private.ingest_tokens with expires_at no later than the
# approval end in config/execution.json; the plaintext never leaves this PC.
param([switch]$Replace)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'host_common.ps1')
. (Join-Path $PSScriptRoot 'pilot_credentials.ps1')
$config = Get-HostConfig $repoRoot
Assert-HostPrincipal $config
$privateRoot = Get-HostPrivateRoot
Protect-PilotCredentialDirectory $privateRoot
$path = Join-Path $privateRoot 'HOOPSEDGE_INGEST_TOKEN.dpapi'
if ((Test-Path -LiteralPath $path) -and -not $Replace) { throw 'An ingest token is already stored; pass -Replace to rotate it' }
$bytes = [byte[]]::new(32)
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$token = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
try {
    $secure = ConvertTo-SecureString $token -AsPlainText -Force
    [System.IO.File]::WriteAllText($path, (ConvertFrom-SecureString $secure))
    if ((Read-HostSecret 'HOOPSEDGE_INGEST_TOKEN') -cne $token) { throw 'Encrypted round trip failed' }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $hash = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($token)) | ForEach-Object { $_.ToString('x2') })
    [ordered]@{ sha256 = $hash; label = "host JACOB daily schedule"; expires_at = $config.activation.end } | ConvertTo-Json
} finally { $token = $null; $secure = $null; $bytes = $null }
