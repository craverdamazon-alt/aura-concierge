# Registers a daily silent Windows Scheduled Task 'AuraBackup' at 03:00 AM
# (Runs scripts\backup-aura.ps1 — survives completely without Antigravity)

$ErrorActionPreference = "Stop"
$taskName = "AuraBackup"
$scriptPath = "C:\AGTEST\scripts\backup-aura.ps1"

$action = New-ScheduledTaskAction `
  -Execute "powershell.exe" `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$scriptPath`""

$trigger = New-ScheduledTaskTrigger -Daily -At "03:00AM"
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -WakeToRun:$false

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description "Daily backup of Aura Concierge code, docs, SQLite DB, and encrypted vault" `
  -Force | Out-Null

Write-Host "Registered daily backup task '$taskName' (runs at 03:00 AM daily)." -ForegroundColor Green
