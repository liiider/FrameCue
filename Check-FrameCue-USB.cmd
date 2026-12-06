@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "fcenv=%LOCALAPPDATA%\FrameCue\usb-python312"
set "fcpy=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if exist "%fcenv%\Scripts\python.exe" goto dependencies
echo Preparing local Python environment for FrameCue USB...
if exist "%fcpy%" (
  "%fcpy%" -m venv "%fcenv%"
) else (
  py -3.12 -m venv "%fcenv%"
)
if errorlevel 1 goto failed
:dependencies
"%fcenv%\Scripts\python.exe" -c "import importlib.metadata as m; assert m.version('pymobiledevice3')=='11.70.0'" >nul 2>nul
if not errorlevel 1 goto run
echo Installing the USB Safari tools from PyPI. The first run may take a few minutes.
"%fcenv%\Scripts\python.exe" -m pip install --disable-pip-version-check --index-url https://pypi.org/simple "pymobiledevice3==11.70.0"
if errorlevel 1 goto failed
:run
"%fcenv%\Scripts\python.exe" -u "server\check-safari-usb.py"
if errorlevel 1 goto failed
pause
exit /b 0
:failed
echo USB check did not finish. Keep this window open to see the message.
pause
exit /b 1
