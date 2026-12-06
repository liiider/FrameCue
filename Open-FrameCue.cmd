@echo off
setlocal
cd /d "%~dp0"
set "FRAMECUE_PORT=5173"
set "FRAMECUE_HOST=0.0.0.0"
set "FRAMECUE_TLS_KEY="
set "FRAMECUE_TLS_CERT="
set "FRAMECUE_URL=http://localhost:5173/"
call :check
if not errorlevel 1 goto ready
node server\build.mjs
if errorlevel 1 goto failed
start "FrameCue local server" /min node.exe server\serve.mjs
for /l %%i in (1,1,10) do (
  call :check
  if not errorlevel 1 goto ready
  timeout /t 1 /nobreak >nul
)
:failed
echo Could not start FrameCue. Run npm.cmd start in this folder to see the error.
pause
exit /b 1
:ready
start "" "%FRAMECUE_URL%"
exit /b 0
:check
powershell.exe -NoProfile -Command "try { $m = Invoke-RestMethod 'http://127.0.0.1:5173/manifest.webmanifest' -TimeoutSec 2; if ($m.name -like '*FrameCue*') { exit 0 } } catch {}; exit 1" >nul 2>&1
exit /b %errorlevel%
