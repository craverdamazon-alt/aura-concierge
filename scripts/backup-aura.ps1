# Safe Aura Concierge Backup Script
# Creates a timestamped ZIP archive of code, docs, SQLite DB, and encrypted vault.enc
# STRICTLY EXCLUDES .env.local, passwords.txt, node_modules, .next, and .concierge-browser
# Automatically copies to Google Drive for Desktop or syncs via rclone if installed.

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$sourceRoot = "C:\AGTEST"
$backupDir = Join-Path $sourceRoot ".concierge-backups"
$stagingDir = Join-Path $env:TEMP ("aura-backup-stage-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
$stamp = Get-Date -Format "yyyy-MM-dd_HH-mm"
$zipName = "aura-backup-$stamp.zip"
$zipPath = Join-Path $backupDir $zipName
$latestPath = Join-Path $backupDir "aura-backup-latest.zip"

New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
New-Item -ItemType Directory -Force -Path $stagingDir | Out-Null

try {
  # Copy core project folders & config files (excluding secrets & build caches)
  $includeDirs = @("src", "scripts", "docs")
  foreach ($dir in $includeDirs) {
    $srcPath = Join-Path $sourceRoot $dir
    if (Test-Path $srcPath) {
      Copy-Item -Path $srcPath -Destination (Join-Path $stagingDir $dir) -Recurse -Force
    }
  }

  $includeFiles = @(
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "next.config.ts",
    "postcss.config.mjs",
    "vitest.config.ts",
    ".env.example",
    ".gitignore",
    "README.md"
  )
  foreach ($file in $includeFiles) {
    $srcFile = Join-Path $sourceRoot $file
    if (Test-Path $srcFile) {
      Copy-Item -Path $srcFile -Destination (Join-Path $stagingDir $file) -Force
    }
  }

  # Copy SQLite database (with WAL files if present) and encrypted vault.enc ONLY
  # Deliberately skips plain-text passwords.txt and aura.log
  $dataStage = Join-Path $stagingDir ".concierge-data"
  New-Item -ItemType Directory -Force -Path $dataStage | Out-Null
  $safeDataFiles = @("concierge.db", "concierge.db-wal", "concierge.db-shm", "vault.enc")
  foreach ($df in $safeDataFiles) {
    $srcData = Join-Path (Join-Path $sourceRoot ".concierge-data") $df
    if (Test-Path $srcData) {
      Copy-Item -Path $srcData -Destination (Join-Path $dataStage $df) -Force
    }
  }

  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  Compress-Archive -Path (Join-Path $stagingDir "*") -DestinationPath $zipPath -CompressionLevel Optimal
  Copy-Item -Path $zipPath -Destination $latestPath -Force

  # Keep the last 10 local backups
  Get-ChildItem -Path $backupDir -Filter "aura-backup-2*.zip" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip 10 |
    Remove-Item -Force -ErrorAction SilentlyContinue

  Write-Host "Created local backup: $zipPath" -ForegroundColor Green

  # Auto-copy to Google Drive for Desktop if installed (checks common Drive mount paths)
  $driveCandidates = @(
    "G:\My Drive\Aura-Backups",
    (Join-Path $env:USERPROFILE "Google Drive\My Drive\Aura-Backups"),
    (Join-Path $env:USERPROFILE "Google Drive\Aura-Backups")
  )
  $syncedDrive = $false
  foreach ($cand in $driveCandidates) {
    $parentDrive = Split-Path $cand -Parent
    if (Test-Path $parentDrive) {
      New-Item -ItemType Directory -Force -Path $cand | Out-Null
      Copy-Item -Path $zipPath -Destination (Join-Path $cand $zipName) -Force
      Copy-Item -Path $latestPath -Destination (Join-Path $cand "aura-backup-latest.zip") -Force
      if (Test-Path (Join-Path $sourceRoot "docs\AURA_MANUAL.md")) {
        Copy-Item -Path (Join-Path $sourceRoot "docs\AURA_MANUAL.md") -Destination (Join-Path $cand "AURA_MANUAL.md") -Force
      }
      if (Test-Path (Join-Path $sourceRoot "docs\conversation-history.md")) {
        Copy-Item -Path (Join-Path $sourceRoot "docs\conversation-history.md") -Destination (Join-Path $cand "conversation-history.md") -Force
      }
      # Prune Drive folder to latest 10 dated archives
      Get-ChildItem -Path $cand -Filter "aura-backup-2*.zip" |
        Sort-Object LastWriteTime -Descending |
        Select-Object -Skip 10 |
        Remove-Item -Force -ErrorAction SilentlyContinue
      Write-Host "Synced backup to Google Drive folder: $cand" -ForegroundColor Cyan
      $syncedDrive = $true
      break
    }
  }

  # Or sync via rclone if user configured a remote named "gdrive"
  if (-not $syncedDrive -and (Get-Command rclone -ErrorAction SilentlyContinue)) {
    rclone copy $latestPath "gdrive:Aura-Backups"
    Write-Host "Synced backup via rclone -> gdrive:Aura-Backups" -ForegroundColor Cyan
  }
} finally {
  if (Test-Path $stagingDir) {
    Remove-Item -Path $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
