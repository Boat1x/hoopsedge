param([ValidateSet('ODDS_API_KEY','HOOPSEDGE_INGEST_TOKEN','GH_TOKEN')][string]$Name = 'ODDS_API_KEY')
$ErrorActionPreference = 'Stop'
if ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name -ine 'JACOB\Novas') { throw 'Run as the approved pilot user JACOB\Novas' }
$privateRoot = Join-Path $env:LOCALAPPDATA 'HoopsEdge\pilot-2026-11-04'
New-Item -ItemType Directory -Path $privateRoot -Force | Out-Null
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true,$false)
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl.SetOwner($identity)
foreach ($sid in @($identity,[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
    $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $privateRoot -AclObject $acl
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = 'HoopsEdge local pilot credential'
$form.Width=560; $form.Height=185; $form.StartPosition='CenterScreen'
$label=New-Object System.Windows.Forms.Label
$label.Text="Enter the existing $Name. Saved with Windows user encryption; no network request."
$label.Left=15;$label.Top=15;$label.Width=510;$label.Height=40
$entry=New-Object System.Windows.Forms.TextBox
$entry.Left=15;$entry.Top=60;$entry.Width=510;$entry.UseSystemPasswordChar=$true
$save=New-Object System.Windows.Forms.Button
$save.Text='Save locally';$save.Left=405;$save.Top=100;$save.Width=120;$save.DialogResult='OK'
$form.Controls.AddRange(@($label,$entry,$save));$form.AcceptButton=$save
try {
    if ($form.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { throw 'Credential entry cancelled; no value stored' }
    if ([string]::IsNullOrWhiteSpace($entry.Text)) { throw 'Empty credential refused' }
    $secret=ConvertTo-SecureString $entry.Text.Trim() -AsPlainText -Force
    $encrypted=ConvertFrom-SecureString $secret
    [System.IO.File]::WriteAllText((Join-Path $privateRoot "$Name.dpapi"),$encrypted)
    Write-Output "$Name stored for the approved Windows user. Provider validity has not been probed."
} finally {
    $entry.Clear();$form.Dispose();$secret=$null;$encrypted=$null
}
