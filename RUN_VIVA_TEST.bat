@echo off
title PAC-MAN // MASM32 Viva Verification Harness
cd /d "%~dp0"

if not exist "viva_debug.exe" (
    echo [Setup] viva_debug.exe not found ? running build.bat...
    call build.bat
    if errorlevel 1 (
        echo [ERROR] Build failed.
        pause
        exit /b 1
    )
)

viva_debug.exe
echo.
pause
