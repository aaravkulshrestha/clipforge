@echo off
rem Runs ClipForge's end-to-end backend test on this PC (register, upload, process, render, edit, download).
cd /d "%~dp0"
set "LOG=%~dp0test_log.txt"
echo ClipForge self-test  %date% %time% > "%LOG%"
echo.
echo  Running ClipForge self-test (about 1-2 minutes). Don't close this window.
echo.
if not exist ".venv\Scripts\python.exe" (
  echo VENV_MISSING - run setup_backend.bat first >> "%LOG%"
  goto :end
)
".venv\Scripts\python.exe" -m pip install -q pytest >> "%LOG%" 2>&1
".venv\Scripts\python.exe" -c "from app.pipeline import media; print('ffmpeg =', media.find_tool('ffmpeg')); print('ffprobe =', media.find_tool('ffprobe'))" >> "%LOG%" 2>&1
set "CF_TEST_DIR=%TEMP%\clipforge-selftest"
set "PYTHONIOENCODING=utf-8"
".venv\Scripts\python.exe" -m pytest -x -q -p no:cacheprovider tests >> "%LOG%" 2>&1
echo PYTEST_EXIT=%errorlevel% >> "%LOG%"
:end
echo DONE >> "%LOG%"
echo.
echo  Finished. Tell Claude.
pause
