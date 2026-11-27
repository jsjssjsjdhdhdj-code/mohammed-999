@echo off
chcp 65001 >nul
setlocal
title Studio Long v1 - Build Windows Installer

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not installed. Please install Node.js 20+ from https://nodejs.org/
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [INFO] Installing dependencies...
    call npm install
    if %errorlevel% neq 0 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

echo [INFO] Running unit tests...
call npm test
if %errorlevel% neq 0 (
    echo [ERROR] Unit tests failed. Aborting build.
    pause
    exit /b 1
)

echo [INFO] Building Windows installer (release\StudioLong-Setup.exe)...
call npm run build
if %errorlevel% neq 0 (
    echo [ERROR] Installer build failed.
    pause
    exit /b 1
)

echo.
echo [SUCCESS] Installer created at: release\StudioLong-Setup.exe
pause
endlocal
