FROM python:3.12-slim

# FFmpeg with libass (captions) + fonts; libgl/glib for OpenCV
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt requirements-ai.txt ./
ARG WITH_WHISPER=true
RUN pip install --no-cache-dir -r requirements.txt \
    && if [ "$WITH_WHISPER" = "true" ]; then pip install --no-cache-dir -r requirements-ai.txt; fi

COPY app ./app
ENV PYTHONUNBUFFERED=1 HF_HOME=/data/models
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*"]
