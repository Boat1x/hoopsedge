# Masked local entry of one host credential, saved with Windows user (DPAPI)
# encryption under %USERPROFILE%\.hoopsedge\host. No network request. Never
# paste credentials into chat, task arguments or repository files.
param([ValidateSet('ODDS_API_KEY', 'HOOPSEDGE_INGEST_TOKEN', 'GH_TOKEN')][string]$Name = 'ODDS_API_KEY')
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'host_common.ps1')
. (Join-Path $PSScriptRoot 'pilot_credentials.ps1')
Assert-HostPrincipal (Get-HostConfig $repoRoot)
$privateRoot = Get-HostPrivateRoot
Protect-PilotCredentialDirectory $privateRoot
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = 'HoopsEdge host credential'
$form.Width = 560; $form.Height = 185; $form.StartPosition = 'CenterScreen'; $form.TopMost = $true
$label = New-Object System.Windows.Forms.Label
$label.Text = "Paste the $Name. Saved with Windows user encryption on this PC; nothing is sent anywhere."
$label.Left = 15; $label.Top = 15; $label.Width = 510; $label.Height = 40
$entry = New-Object System.Windows.Forms.TextBox
$entry.Left = 15; $entry.Top = 60; $entry.Width = 510; $entry.UseSystemPasswordChar = $true
$save = New-Object System.Windows.Forms.Button
$save.Text = 'Save locally'; $save.Left = 405; $save.Top = 100; $save.Width = 120; $save.DialogResult = 'OK'
$form.Controls.AddRange(@($label, $entry, $save)); $form.AcceptButton = $save
try {
    if ($form.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { throw 'Credential entry cancelled; no value stored' }
    $value = $entry.Text.Trim()
    if (-not (Test-HostSecretFormat $Name $value)) { throw "That does not look like a $Name; nothing stored" }
    $secret = ConvertTo-SecureString $value -AsPlainText -Force
    [System.IO.File]::WriteAllText((Join-Path $privateRoot "$Name.dpapi"), (ConvertFrom-SecureString $secret))
    if ((Read-HostSecret $Name) -cne $value) { throw 'Encrypted round trip failed' }
    Write-Output "$Name stored for $([System.Security.Principal.WindowsIdentity]::GetCurrent().Name). Provider validity has not been probed."
} finally {
    $entry.Clear(); $form.Dispose(); $secret = $null; $value = $null
}
