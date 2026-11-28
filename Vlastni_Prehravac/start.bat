@echo off
cd /d "%~dp0"
if exist "dist\Pulse Music Player\Pulse Music Player.exe" (
    start "" "dist\Pulse Music Player\Pulse Music Player.exe" %*
) else if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" app.py %*
) else (
    echo Pulse Player neni sestaven ani nainstalovan.
    echo Spustte nejprve build.bat ^(vytvori dist\Pulse Music Player\^).
    pause
    exit /b 1
)
