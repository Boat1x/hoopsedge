# Operate the JACOB host schedule that replaces the GitHub Actions cron.
#   -Action Register   create the three daily tasks (disabled)
#   -Action Preflight  run run_host_slot.ps1 -Preflight FROM Task Scheduler and
#                      report whether that context can read every credential
#   -Action Activate   after a passing preflight on the pushed commit: write
#                      readiness and enable the tasks
#   -Action Status     tasks, last results, newest launcher logs
#   -Action Remove     rollback: unregister the tasks (records are kept)
# The tasks run only the existing 10:41/17:17/18:41 Eastern slots, inside the
# dated approval in config/execution.json. No extra cadence or paid budget.
param([Parameter(Mandatory = $true)][ValidateSet('Register', 'Preflight', 'Activate', 'Status', 'Remove')][string]$Action)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'host_common.ps1')
$config = Get-HostConfig $repoRoot
$slots = @('10:41', '17:17', '18:41')
$logDirectory = Join-Path $repoRoot 'reports\executions\host-daily'
$privateRoot = Get-HostPrivateRoot
$escape = { param($value) [System.Security.SecurityElement]::Escape($value) }
$preflightTask = 'HoopsEdge-Daily-Preflight'

function New-TaskXml([string]$Arguments, [string]$Trigger, [string]$Description) {
    $principal = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    # InteractiveToken: no stored Windows password; Novas must stay signed in
    # (a locked screen is fine). DPAPI credentials need this user's logon.
    return @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>$(& $escape $Description)</Description></RegistrationInfo>
  <Triggers>$Trigger</Triggers>
  <Principals><Principal id="Author"><UserId>$(& $escape $principal)</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowHardTerminate>true</AllowHardTerminate><StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable><Enabled>false</Enabled><WakeToRun>true</WakeToRun><ExecutionTimeLimit>PT2H</ExecutionTimeLimit></Settings>
  <Actions Context="Author"><Exec><Command>powershell.exe</Command><Arguments>$(& $escape $Arguments)</Arguments><WorkingDirectory>$(& $escape $repoRoot)</WorkingDirectory></Exec></Actions>
</Task>
"@
}

function Get-SlotArguments([string]$Slot) {
    return '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $repoRoot 'scripts\run_host_slot.ps1') + '" -Slot ' + $Slot
}

Assert-HostPrincipal $config
if ((Get-TimeZone).Id -ne 'Eastern Standard Time') { throw 'Task triggers assume this PC runs on Eastern time' }
New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null

switch ($Action) {
    'Register' {
        if ($config.activation.slot_policy -ne 'daily-existing-slots') { throw 'config/execution.json does not approve a recurring host schedule' }
        $start = [DateTimeOffset]::Parse($config.activation.start)
        $first = [TimeZoneInfo]::ConvertTime($start, (Get-EasternZone)).Date
        $endLocal = ConvertTo-HostLocalBoundary $config.activation.end
        foreach ($slot in $slots) {
            $name = Get-HostTaskName $slot
            if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $name -Confirm:$false }
            $begin = $first.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture) + "T$($slot):00"
            $trigger = "<CalendarTrigger><StartBoundary>$begin</StartBoundary><EndBoundary>$endLocal</EndBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>"
            $xml = New-TaskXml (Get-SlotArguments $slot) $trigger "HoopsEdge existing $slot Eastern decision slot on this PC (replaces the GitHub cron). Approval ends $($config.activation.end)."
            Register-ScheduledTask -TaskName $name -Xml $xml | Out-Null
            [IO.File]::WriteAllText((Join-Path $logDirectory "$name.xml"), $xml, [Text.Encoding]::Unicode)
            Write-Output "$name registered disabled: daily $slot from $begin until $endLocal"
        }
    }
    'Preflight' {
        if (Get-ScheduledTask -TaskName $preflightTask -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $preflightTask -Confirm:$false }
        $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $repoRoot 'scripts\run_host_slot.ps1') + '" -Preflight'
        $xml = (New-TaskXml $arguments '' 'HoopsEdge one-off scheduler-context preflight; no pipeline or provider request') -replace '<Enabled>false</Enabled>', '<Enabled>true</Enabled>' -replace '<Triggers></Triggers>', ''
        $previous = Join-Path $privateRoot 'preflight.json'
        if (Test-Path -LiteralPath $previous) { Remove-Item -LiteralPath $previous }
        Register-ScheduledTask -TaskName $preflightTask -Xml $xml | Out-Null
        try {
            Start-ScheduledTask -TaskName $preflightTask
            $deadline = (Get-Date).AddMinutes(3)
            do { Start-Sleep -Seconds 2; $state = (Get-ScheduledTask -TaskName $preflightTask).State } while ($state -eq 'Running' -and (Get-Date) -lt $deadline)
            Start-Sleep -Seconds 1
            $info = Get-ScheduledTaskInfo -TaskName $preflightTask
            Write-Output ("Preflight task result 0x{0:X}" -f $info.LastTaskResult)
        } finally {
            Unregister-ScheduledTask -TaskName $preflightTask -Confirm:$false
        }
        if (-not (Test-Path -LiteralPath $previous)) { throw 'The scheduled context wrote no preflight result; see reports\executions\host-daily\launcher-*-preflight.log' }
        Get-Content -LiteralPath $previous -Raw
    }
    'Activate' {
        $commit = (& git -C $repoRoot rev-parse HEAD).Trim()
        if (& git -C $repoRoot status --porcelain --untracked-files=no) { throw 'Tracked checkout is dirty' }
        & git -C $repoRoot fetch --quiet origin main
        $remote = (& git -C $repoRoot rev-parse origin/main).Trim()
        if ($commit -cne $remote) { throw "Local commit $commit is not the pushed main $remote" }
        $preflightPath = Join-Path $privateRoot 'preflight.json'
        if (-not (Test-Path -LiteralPath $preflightPath)) { throw 'Run -Action Preflight first' }
        $preflight = Get-Content -LiteralPath $preflightPath -Raw | ConvertFrom-Json
        if (-not $preflight.ok -or $preflight.commit -cne $commit) { throw 'The latest preflight did not pass on this commit' }
        if (([DateTimeOffset]::UtcNow - [DateTimeOffset]::Parse($preflight.checked_at)).TotalHours -gt 24) { throw 'Preflight is older than 24 hours; rerun it' }
        foreach ($slot in $slots) {
            [xml]$task = Export-ScheduledTask -TaskName (Get-HostTaskName $slot)
            $trigger = $task.Task.Triggers.CalendarTrigger
            if (@($trigger).Count -ne 1 -or $trigger.ScheduleByDay.DaysInterval -ne '1' -or -not $trigger.StartBoundary.EndsWith("T$($slot):00")) { throw "Unexpected trigger on $(Get-HostTaskName $slot)" }
            if ($trigger.EndBoundary -ne (ConvertTo-HostLocalBoundary $config.activation.end)) { throw 'Task expiry differs from approval' }
            if ($task.Task.Actions.Exec.Arguments -ne (Get-SlotArguments $slot) -or $task.Task.Settings.RestartOnFailure) { throw 'Unexpected task command or retry' }
        }
        $readiness = [ordered]@{
            deployed_commit = $commit
            prerequisites_verified = $true
            github_token_repository = 'Boat1x/hoopsedge'
            expires_at = [DateTimeOffset]::Parse($config.activation.end).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
            verified_at = [DateTimeOffset]::UtcNow.ToString('o')
            preflight_checked_at = $preflight.checked_at
            additional_material_polling_enabled = $false
            paid_refresh_enabled = $false
        }
        [IO.File]::WriteAllText((Join-Path $privateRoot 'readiness.json'), ($readiness | ConvertTo-Json -Depth 5))
        $tasks = foreach ($slot in $slots) {
            $name = Get-HostTaskName $slot
            Enable-ScheduledTask -TaskName $name | Out-Null
            $info = Get-ScheduledTaskInfo -TaskName $name
            [pscustomobject]@{ task = $name; state = (Get-ScheduledTask -TaskName $name).State.ToString(); next_run_local = $info.NextRunTime.ToString('o') }
        }
        $result = [ordered]@{ classification = 'Host daily schedule activation; not a forecast'; activated_at = [DateTimeOffset]::UtcNow.ToString('o'); readiness = $readiness; tasks = @($tasks); paid_provider_requests = 0 }
        $result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $logDirectory 'activation.json') -Encoding utf8
        $result | ConvertTo-Json -Depth 6
    }
    'Status' {
        foreach ($slot in $slots) {
            $name = Get-HostTaskName $slot
            $task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
            if (-not $task) { Write-Output "$name not registered"; continue }
            $info = Get-ScheduledTaskInfo -TaskName $name
            Write-Output ("{0} {1} last {2} result 0x{3:X} next {4}" -f $name, $task.State, $info.LastRunTime, $info.LastTaskResult, $info.NextRunTime)
        }
        Get-ChildItem -LiteralPath $logDirectory -Filter 'launcher-*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, LastWriteTime | Format-Table | Out-String
    }
    'Remove' {
        foreach ($slot in $slots) {
            $name = Get-HostTaskName $slot
            if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $name -Confirm:$false; Write-Output "$name removed" }
        }
    }
}
