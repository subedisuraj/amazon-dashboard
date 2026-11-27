# Registers a Windows scheduled task that refreshes the dashboard data every morning
# and raises reorder notifications. Re-run to change the time; remove with:
#   Unregister-ScheduledTask -TaskName 'My Store dashboard refresh' -Confirm:$false
param([string]$At = '08:00')

$root = $PSScriptRoot
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$node`" fetch.mjs >> data\refresh.log 2>&1`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At $At
# StartWhenAvailable: if the PC was off at the scheduled time, run as soon as it's back on.
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName 'My Store dashboard refresh' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Output "Scheduled daily refresh at $At (task: 'My Store dashboard refresh')."
