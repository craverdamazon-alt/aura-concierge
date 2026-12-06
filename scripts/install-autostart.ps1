# Registers Aura Concierge to auto-start silently whenever you log into Windows
# (No administrator elevation required)

$ErrorActionPreference = "Stop"
$taskName = "AuraConcierge"
$vbsPath = "C:\AGTEST\scripts\start-aura-silent.vbs"

if (-not (Test-Path "C:\AGTEST\.next\BUILD_ID")) {
  Write-Host "Production build not found. Running 'npm run build' first..." -ForegroundColor Yellow
  Push-Location "C:\AGTEST"
  npm run build
  Pop-Location
}

$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbsPath`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit (New-TimeSpan -Days 365)

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description "Runs Aura Personal AI Concierge silently on http://localhost:3001" `
  -Force | Out-Null

Write-Host "Registered Windows Scheduled Task '$taskName' (runs silently at login)." -ForegroundColor Green
Write-Host "To start it right now in the background, run:" -ForegroundColor Cyan
Write-Host "  Start-ScheduledTask -TaskName AuraConcierge"
