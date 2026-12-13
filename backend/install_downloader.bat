@echo off
setlocal EnableDelayedExpansion
rem Installs what the YouTube -> MP4 page needs: yt-dlp (+ yt-dlp-ejs) and a JavaScript runtime.
cd /d "%~dp0"
set "LOG=%~dp0downloader_log.txt"
echo Downloader setup  %date% %time% > "%LOG%"
echo.
echo  Installing the YouTube downloader. Don't close this window.
echo.
if not exist ".venv\Scripts\python.exe" (
  echo VENV_MISSING >> "%LOG%"
  echo  Run setup_backend.bat first.
  goto :end
)
echo [1/2] Installing yt-dlp...
".venv\Scripts\python.exe" -m pip install -U "yt-dlp[default]" >> "%LOG%" 2>&1
echo YTDLP_EXIT=!errorlevel! >> "%LOG%"
".venv\Scripts\python.exe" -c "import yt_dlp,yt_dlp_ejs;print('YTDLP_OK',yt_dlp.version.__version__)" >> "%LOG%" 2>&1

echo [2/2] Checking for a JavaScript runtime (Deno, or Node.js 22.6+)...
set "JS="
where deno >nul 2>&1 && set "JS=deno"
if not defined JS if exist "%USERPROFILE%\.deno\bin\deno.exe" set "JS=deno"
if not defined JS (
  for /f "delims=" %%V in ('node -p "+process.versions.node.split('.')[0]*100+ +process.versions.node.split('.')[1]" 2^>nul') do set "NODEV=%%V"
  if defined NODEV if !NODEV! geq 2206 set "JS=node"
)
if not defined JS (
  echo  No suitable runtime found - installing Deno with winget...
  winget install --id DenoLand.Deno -e --source winget --accept-package-agreements --accept-source-agreements >> "%LOG%" 2>&1
  echo DENO_WINGET_EXIT=!errorlevel! >> "%LOG%"
  set "JS=deno (just installed)"
)
echo JS_RUNTIME=!JS! >> "%LOG%"
:end
echo DONE >> "%LOG%"
echo.
echo  Finished. Restart the backend, then tell Claude.
pause
