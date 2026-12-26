@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\pngjs" call npm.cmd ci --ignore-scripts --no-audit --no-fund
node assistant.cjs
pause
