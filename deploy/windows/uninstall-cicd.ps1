$ErrorActionPreference = 'Stop'
$taskName = 'HireFlow Backend Deployment'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task -and $task.State -eq 'Running') { throw 'Wait for the current deployment to complete before uninstalling.' }
if ($task) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false }
Write-Host 'Scheduled task removed. Containers, database, configuration and backups are retained.'
