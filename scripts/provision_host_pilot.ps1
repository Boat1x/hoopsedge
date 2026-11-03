param([switch]$RegisterDisabled)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$config = Get-Content -LiteralPath (Join-Path $repoRoot 'config\execution.json') -Raw | ConvertFrom-Json
if ([Environment]::MachineName -ine $config.activation.host -or [System.Security.Principal.WindowsIdentity]::GetCurrent().Name -ine "$($config.activation.host)\$($config.activation.user)") { throw 'Unapproved host or principal' }
$destination = Join-Path $repoRoot 'reports\executions\host-pilot-2026-11-04'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$principal = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$escape = { param($value) [System.Security.SecurityElement]::Escape($value) }
foreach ($due in $config.activation.scheduled_slots) {
    $at = [DateTimeOffset]::Parse($due)
    $label = $at.ToUniversalTime().ToString('HHmm')
    $name = "HoopsEdge-Pilot-20261104-$label"
    $actionArgs = '-NoProfile -NonInteractive -WindowStyle Hidden -File "' + (Join-Path $repoRoot 'scripts\run_host_slot.ps1') + '" -ScheduledFor "' + $due + '"'
    # One trigger per approved slot, no repetition/restart, expiry prevents
    # catch-up execution after the one-day approval. Logon token avoids a stored
    # Windows password; Novas must remain logged on (a locked session is fine).
    $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Bounded HoopsEdge Nov4 existing-slot replacement; registered disabled pending readiness.</Description></RegistrationInfo>
  <Triggers><TimeTrigger><StartBoundary>$due</StartBoundary><EndBoundary>$($config.activation.end)</EndBoundary><Enabled>true</Enabled></TimeTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>$(& $escape $principal)</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>true</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>true</StopIfGoingOnBatteries><AllowHardTerminate>true</AllowHardTerminate><StartWhenAvailable>false</StartWhenAvailable><RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable><Enabled>false</Enabled><WakeToRun>true</WakeToRun><ExecutionTimeLimit>PT2H</ExecutionTimeLimit><DeleteExpiredTaskAfter>PT24H</DeleteExpiredTaskAfter></Settings>
  <Actions Context="Author"><Exec><Command>powershell.exe</Command><Arguments>$(& $escape $actionArgs)</Arguments><WorkingDirectory>$(& $escape $repoRoot)</WorkingDirectory></Exec></Actions>
</Task>
"@
    $path = Join-Path $destination "$name.xml"
    [System.IO.File]::WriteAllText($path, $xml, [System.Text.Encoding]::Unicode)
    if ($RegisterDisabled) {
        if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { throw "Task already exists: $name; review rather than overwrite" }
        Register-ScheduledTask -TaskName $name -Xml $xml | Select-Object TaskName,State
    } else { Write-Output $path }
}
