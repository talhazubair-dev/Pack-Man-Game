@echo off
title PAC-MAN - 32-bit x86 MASM Arcade Launcher
cd /d "%~dp0"

echo ============================================================
echo   PAC-MAN Arcade Game - 32-bit x86 MASM Backend
echo ============================================================
echo.

REM 1. Verify Python is installed
where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python is not installed or not in PATH.
    echo Please install Python 3 from https://www.python.org/downloads/
    echo Check "Add Python to PATH" during installation.
    echo.
    pause
    exit /b 1
)

REM 2. Auto-install Flask if missing
python -c "import flask" >nul 2>&1
if errorlevel 1 (
    echo [Setup] Installing Flask dependency...
    python -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [ERROR] Failed to install Flask. Check internet connection.
        pause
        exit /b 1
    )
)

REM 3. Auto-build MASM DLL if missing
if not exist "pacman_engine.dll" (
    echo [Setup] pacman_engine.dll not found - running build.bat...
    call build.bat
    if errorlevel 1 (
        echo [ERROR] Could not build pacman_engine.dll.
        pause
        exit /b 1
    )
)

REM 4. Start the local MASM32 server and automatically open the browser
echo [OK] Starting local MASM32 server on http://127.0.0.1:5000 ...
echo [OK] Opening your browser automatically...
echo [Tip] Press F9 inside the browser during your viva to view live x86 registers!
echo [Tip] Close this window to stop the game server.
echo.

python server.py --open

echo.
echo Server stopped.
pause
