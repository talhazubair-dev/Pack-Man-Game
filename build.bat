@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo   Building 32-bit MASM Pac-Man Engine (pacman_engine.dll)
echo ============================================================

where ml.exe >nul 2>&1
if %errorlevel%==0 (
    echo [Toolchain] Microsoft MASM ^(ml.exe / link.exe^) detected!
    ml /c /coff /Zd /Zi /Iasm /Foasm\pacman_engine.obj asm\pacman_engine.asm
    if errorlevel 1 exit /b 1
    link /DLL /DEBUG /DEF:asm\pacman_engine.def /OUT:pacman_engine.dll asm\pacman_engine.obj kernel32.lib
    if errorlevel 1 exit /b 1
    cl /nologo /O2 asm\bridge32.c /Fe:bridge32.exe
    cl /nologo /Zi asm\viva_debug.c /Fe:viva_debug.exe
    echo [OK] Built with Microsoft MASM + Visual Studio!
    exit /b 0
)

if exist "C:\msys64\ucrt64\bin\uasm.exe" (
    echo [Toolchain] UASM ^(MASM-compatible^) + 32-bit MinGW GCC detected!
    "C:\msys64\ucrt64\bin\uasm.exe" -coff -Zi -Iasm -Fo=asm\pacman_engine.obj asm\pacman_engine.asm
    if errorlevel 1 exit /b 1
    "C:\MinGW\bin\gcc.exe" -shared -o pacman_engine.dll asm\pacman_engine.obj asm\pacman_engine.def -lkernel32 -Wl,--enable-stdcall-fixup -Wl,--kill-at
    if errorlevel 1 exit /b 1
    "C:\MinGW\bin\gcc.exe" -O2 -o bridge32.exe asm\bridge32.c
    if errorlevel 1 exit /b 1
    "C:\MinGW\bin\gcc.exe" -g -O0 -o viva_debug.exe asm\viva_debug.c
    if errorlevel 1 exit /b 1
    echo [OK] Built pacman_engine.dll, bridge32.exe, and viva_debug.exe!
    exit /b 0
)

echo [ERROR] Neither Microsoft MASM ^(ml.exe^) nor UASM was found.
exit /b 1
