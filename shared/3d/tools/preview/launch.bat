@echo off
setlocal

if not defined PORT set "PORT=8767"
set "QUERY="
if not "%~1"=="" set "QUERY=?mode=%~1"
set "URL=http://127.0.0.1:%PORT%/3d/tools/preview/%QUERY%"

for %%I in ("%~dp0..\..\..") do set "SHARED_DIR=%%~fI"

set "PY="
python -c "import sys; raise SystemExit(0 if sys.version_info[0] >= 3 else 1)" >nul 2>&1 && set "PY=python"
if not defined PY (py -3 --version >nul 2>&1 && set "PY=py -3")
if not defined PY (python3 -c "import sys; raise SystemExit(0 if sys.version_info[0] >= 3 else 1)" >nul 2>&1 && set "PY=python3")
if not defined PY (
    echo [ERROR] Python 3 was not found in PATH.
    pause
    exit /b 1
)

echo Serving "%SHARED_DIR%" on http://127.0.0.1:%PORT%/
echo Preview: %URL%
echo Press Ctrl+C to stop.
echo.

if not defined NO_OPEN (
    start "" /b cmd /c "ping -n 2 127.0.0.1 >nul & start "" "%URL%""
)

%PY% -m http.server %PORT% --bind 127.0.0.1 --directory "%SHARED_DIR%"
if errorlevel 1 (
    echo.
    echo [ERROR] Server exited with code %errorlevel%.
    pause
    exit /b %errorlevel%
)
