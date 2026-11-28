# Remove the optional autostart task. Does not touch the app's data.
$name = 'Mission Control'
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $name -Confirm:$false; Write-Host "Removed '$name'." } else { Write-Host "No task named '$name'." }
