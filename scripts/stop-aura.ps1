# Stops any running Aura server on port 3001 cleanly
$conns = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue
if (-not $conns) {
  Write-Host "Aura is not currently listening on port 3001." -ForegroundColor Yellow
  exit 0
}
foreach ($c in $conns) {
  Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
  Write-Host "Stopped Aura process (PID $($c.OwningProcess)) on port 3001." -ForegroundColor Green
}
