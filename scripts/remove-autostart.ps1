# Removes the AuraConcierge Windows auto-start Scheduled Task and stops Aura
& "C:\AGTEST\scripts\stop-aura.ps1"
Unregister-ScheduledTask -TaskName "AuraConcierge" -Confirm:$false -ErrorAction SilentlyContinue
Write-Host "Removed Windows auto-start task 'AuraConcierge'." -ForegroundColor Green
