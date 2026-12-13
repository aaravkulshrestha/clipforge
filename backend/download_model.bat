@echo off
rem Downloads the Whisper speech model into backend\data\models with a visible progress bar.
cd /d "%~dp0"
set "HF_HUB_DISABLE_XET=1"
set "HF_HUB_DOWNLOAD_TIMEOUT=60"
set "PYTHONIOENCODING=utf-8"
set "MODEL=small"
for /f "tokens=1,* delims==" %%A in ('findstr /b /i "WHISPER_MODEL=" .env 2^>nul') do if not "%%B"=="" set "MODEL=%%B"
echo.
echo  Downloading Whisper model "%MODEL%" into backend\data\models
echo  (small is about 460 MB). Keep this window open until it says DONE.
echo.
".venv\Scripts\python.exe" -c "import sys;from faster_whisper.utils import download_model;from faster_whisper import WhisperModel;m=sys.argv[1];p=download_model(m,cache_dir=r'data\models');print('Downloaded to',p);WhisperModel(m,device='cpu',compute_type='int8',download_root=r'data\models');print('MODEL_OK');open('model_log.txt','w').write('MODEL_OK '+p)" %MODEL%
if errorlevel 1 (echo MODEL_FAILED> model_log.txt & echo. & echo  Download failed - tell Claude what the window shows.) else (echo. & echo  DONE. Model is ready.)
echo.
pause
