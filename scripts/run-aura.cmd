@echo off
cd /d C:\AGTEST
if not exist ".concierge-data" mkdir ".concierge-data"
node node_modules\next\dist\bin\next start -p 3001 >> ".concierge-data\aura.log" 2>&1
