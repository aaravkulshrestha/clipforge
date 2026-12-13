@echo off
rem Enables NVIDIA GPU transcription: installs the CUDA 12 cuBLAS + cuDNN 9 runtime into backend\.venv
rem (about 1 GB) and checks that Whisper can actually run on the GPU. Log: gpu_log.txt
cd /d "%~dp0"
set "LOG=%~dp0gpu_log.txt"
set "PYTHONIOENCODING=utf-8"
echo ClipForge GPU setup  %date% %time% > "%LOG%"
echo.
echo  Installing the NVIDIA CUDA runtime for faster transcription (about 1 GB).
echo  Keep this window open until it says DONE.
echo.
if not exist ".venv\Scripts\python.exe" (
  echo VENV_MISSING - run setup_backend.bat first >> "%LOG%"
  echo  The backend isn't set up yet. Run setup_backend.bat first.
  goto :end
)
".venv\Scripts\python.exe" -m pip install -r requirements-gpu.txt >> "%LOG%" 2>&1
if errorlevel 1 (
  echo GPU_INSTALL_FAILED >> "%LOG%"
  echo  Install failed - see gpu_log.txt
  goto :end
)
echo  Checking the GPU...
".venv\Scripts\python.exe" -c "from app.pipeline import transcribe as t; import numpy as np; from faster_whisper import WhisperModel; m=WhisperModel('small', device='cuda', compute_type='float16', download_root=r'data\models'); list(m.transcribe(np.zeros(16000, dtype=np.float32))[0]); print('GPU_OK')" >> "%LOG%" 2>&1
if errorlevel 1 (
  echo GPU_CHECK_FAILED >> "%LOG%"
  echo  The GPU check failed - see gpu_log.txt. Transcription will keep using the CPU.
) else (
  echo  DONE. Transcription will use the GPU after you restart the backend.
)
:end
echo.
pause
