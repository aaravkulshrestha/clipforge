@echo off
setlocal EnableDelayedExpansion
rem ClipForge backend setup: checks Python + FFmpeg, creates .venv, installs requirements.
rem Everything is written to setup_log.txt next to this file.
cd /d "%~dp0"
set "LOG=%~dp0setup_log.txt"
echo ClipForge backend setup  %date% %time% > "%LOG%"
echo.
echo  ClipForge backend setup - this can take a few minutes. Don't close this window.
echo.

echo [1/6] Looking for Python...
set "PY="
where py >nul 2>&1
if !errorlevel! equ 0 set "PY=py -3"
if not defined PY (
  where python >nul 2>&1
  if !errorlevel! equ 0 set "PY=python"
)
if not defined PY (
  echo PYTHON_MISSING >> "%LOG%"
  echo   Python was not found. Install Python 3.11-3.13 from python.org and tick "Add to PATH".
  goto :ffmpeg
)
echo === python === >> "%LOG%"
%PY% --version >> "%LOG%" 2>&1
%PY% -c "import sys;print(sys.executable);sys.exit(0 if sys.version_info>=(3,11) else 1)" >> "%LOG%" 2>&1
if !errorlevel! neq 0 (
  echo PYTHON_TOO_OLD >> "%LOG%"
  echo   Python is older than 3.11. Install Python 3.12 from python.org.
  goto :ffmpeg
)

echo [2/6] Creating virtual environment in backend\.venv ...
if not exist ".venv\Scripts\python.exe" (
  %PY% -m venv .venv >> "%LOG%" 2>&1
)
if not exist ".venv\Scripts\python.exe" (
  echo VENV_FAILED >> "%LOG%"
  echo   Could not create the virtual environment. See setup_log.txt
  goto :ffmpeg
)
set "VPY=.venv\Scripts\python.exe"

echo [3/6] Upgrading pip...
echo === pip upgrade === >> "%LOG%"
%VPY% -m pip install --upgrade pip >> "%LOG%" 2>&1

echo [4/6] Installing requirements.txt ...
echo === requirements.txt === >> "%LOG%"
%VPY% -m pip install -r requirements.txt >> "%LOG%" 2>&1
echo REQ_EXIT=!errorlevel! >> "%LOG%"

echo [5/6] Installing requirements-ai.txt (faster-whisper) ...
echo === requirements-ai.txt === >> "%LOG%"
%VPY% -m pip install -r requirements-ai.txt >> "%LOG%" 2>&1
echo AI_EXIT=!errorlevel! >> "%LOG%"

echo === import check === >> "%LOG%"
%VPY% -c "import importlib.util as u;mods=['fastapi','uvicorn','sqlalchemy','pydantic','pydantic_settings','email_validator','python_multipart','bcrypt','jwt','httpx','numpy','cv2','boto3','psycopg','celery','redis','faster_whisper'];[print(m,'OK' if u.find_spec(m) else 'MISSING') for m in mods]" >> "%LOG%" 2>&1
%VPY% -c "import app.main;print('APP_IMPORT_OK')" >> "%LOG%" 2>&1

:ffmpeg
echo [6/6] Checking FFmpeg...
echo === ffmpeg === >> "%LOG%"
where ffmpeg >> "%LOG%" 2>&1
if !errorlevel! neq 0 (
  echo FFMPEG_MISSING >> "%LOG%"
) else (
  ffmpeg -hide_banner -version 2>&1 | findstr /b "ffmpeg version" >> "%LOG%"
  ffmpeg -hide_banner -filters 2>nul | findstr /c:" ass " >> "%LOG%" && echo LIBASS_OK >> "%LOG%" || echo LIBASS_MISSING >> "%LOG%"
)
where ffprobe >nul 2>&1 && echo FFPROBE_OK >> "%LOG%" || echo FFPROBE_MISSING >> "%LOG%"

echo SETUP_DONE >> "%LOG%"
echo.
echo  Done. Results are in setup_log.txt - you can close this window and tell Claude.
pause
