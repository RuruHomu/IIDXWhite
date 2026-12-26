@echo off
setlocal
cd /d "%~dp0"
set "IIDX_NO_UPLOAD=1"
call "%~dp0IIDX.cmd"
