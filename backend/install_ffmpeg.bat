@echo off
setlocal EnableDelayedExpansion
rem Installs FFmpeg (Gyan full build: includes libass for burned-in captions) via winget.
cd /d "%~dp0"
set "LOG=%~dp0ffmpeg_log.txt"
echo FFmpeg install  %date% %time% > "%LOG%"
echo.
echo  Installing FFmpeg with winget. Accept any prompts. Don't close this window.
echo.
where winget >nul 2>&1
if !errorlevel! neq 0 (
  echo WINGET_MISSING >> "%LOG%"
  echo  winget is not available. Install "App Installer" from the Microsoft Store, then run this again.
  goto :end
)
winget install --id Gyan.FFmpeg -e --source winget --accept-package-agreements --accept-source-agreements >> "%LOG%" 2>&1
echo WINGET_EXIT=!errorlevel! >> "%LOG%"

rem The new PATH only applies to new windows, so look for ffmpeg directly.
set "FF="
if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe" set "FF=%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe"
if not defined FF for /f "delims=" %%F in ('dir /b /s "%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg*\ffmpeg.exe" 2^>nul') do set "FF=%%F"
if not defined FF (
  echo FFMPEG_NOT_FOUND_AFTER_INSTALL >> "%LOG%"
  goto :end
)
echo FFMPEG_PATH=!FF! >> "%LOG%"
"!FF!" -hide_banner -version 2>&1 | findstr /b "ffmpeg version" >> "%LOG%"
"!FF!" -hide_banner -filters 2>nul | findstr /c:" ass " >nul && echo LIBASS_OK >> "%LOG%" || echo LIBASS_MISSING >> "%LOG%"
:end
echo DONE >> "%LOG%"
echo.
echo  Done. Tell Claude. Open a NEW terminal afterwards so it sees ffmpeg on PATH.
pause
