function Protect-PilotCredentialDirectory([string]$Directory) {
    New-Item -ItemType Directory -Path $Directory -Force | Out-Null
    $acl = Get-Acl -LiteralPath $Directory
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($existingRule in @($acl.Access)) { $acl.RemoveAccessRuleSpecific($existingRule) }
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    foreach ($sid in @($identity, [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
        $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
        $acl.AddAccessRule($rule)
    }
    # Persist only modified access rules. Windows PowerShell 5.1 Set-Acl can
    # attempt to persist audit information and demand SeSecurityPrivilege.
    [System.IO.Directory]::SetAccessControl($Directory, $acl)
}
