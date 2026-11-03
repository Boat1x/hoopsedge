$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'pilot_credentials.ps1')
$fixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ('hoopsedge-credential-fixture-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixtureRoot | Out-Null
$fixtureFile = Join-Path $fixtureRoot 'fixture.dpapi'
$secure = ConvertTo-SecureString 'fixture-only-no-live-credential' -AsPlainText -Force
[IO.File]::WriteAllText($fixtureFile, (ConvertFrom-SecureString $secure))
$before = (Get-FileHash -LiteralPath $fixtureFile -Algorithm SHA256).Hash
$acl = Get-Acl -LiteralPath $fixtureRoot
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545'),'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow'))
[IO.Directory]::SetAccessControl($fixtureRoot, $acl)
$expected = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18') | Sort-Object
foreach ($iteration in 1..2) {
    Protect-PilotCredentialDirectory $fixtureRoot
    foreach ($path in @($fixtureRoot, $fixtureFile)) {
        $afterAcl = Get-Acl -LiteralPath $path
        $actual = @($afterAcl.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value }) | Sort-Object -Unique
        if (Compare-Object $expected $actual) { throw 'Credential ACL includes an unexpected principal or omits an authorized principal' }
        if (@($afterAcl.Access | Where-Object { $_.AccessControlType -ne 'Allow' -or $_.FileSystemRights -ne 'FullControl' }).Count) { throw 'Unexpected credential permissions' }
    }
    if (-not (Get-Acl -LiteralPath $fixtureRoot).AreAccessRulesProtected) { throw 'Directory inheritance was not disabled' }
    if ((Get-FileHash -LiteralPath $fixtureFile -Algorithm SHA256).Hash -ne $before) { throw 'Existing ciphertext changed' }
    $restored = ConvertTo-SecureString ([IO.File]::ReadAllText($fixtureFile))
    if ([Net.NetworkCredential]::new('', $restored).Password -ne 'fixture-only-no-live-credential') { throw 'DPAPI fixture roundtrip failed' }
}
Write-Output 'Credential ACL regression passed: unexpected inherited/explicit access removed, only operator and SYSTEM retained, ciphertext preserved, repeat-safe, DPAPI roundtrip valid. No live credentials read.'
# Remove exactly the two created fixture paths; no recursive deletion.
Remove-Item -LiteralPath $fixtureFile
Remove-Item -LiteralPath $fixtureRoot
