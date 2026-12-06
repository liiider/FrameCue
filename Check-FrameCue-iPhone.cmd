@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "FRAMECUE_PORT=5175"
set "FRAMECUE_HOST=0.0.0.0"
node server\serve.mjs --device-check --verify-lan
if errorlevel 1 pause
