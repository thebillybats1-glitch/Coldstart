# SinhaSpeech Whisper on Modal

Serverless T4 GPU endpoint serving [`SinhaSpeech/whisper-small-sinhala-run12-best`](https://huggingface.co/SinhaSpeech/whisper-small-sinhala-run12-best) for Sinhaline (`sinhaspeech-http` STT adapter).

## Prerequisites

- Python 3.10+ (tested on Python 3.13 locally)
- A [Modal](https://modal.com) account

## Local Setup

```powershell
python -m venv services\sinhaspeech-modal\.venv
services\sinhaspeech-modal\.venv\Scripts\python.exe -m pip install modal
services\sinhaspeech-modal\.venv\Scripts\modal.exe setup
```

## Secret & Deployment

Create a secret named `sinhaline-stt` containing `SINHASPEECH_API_TOKEN` (any strong random bearer token, also stored in `.env.local` and Vercel env vars):

```powershell
services\sinhaspeech-modal\.venv\Scripts\modal.exe secret create sinhaline-stt SINHASPEECH_API_TOKEN="<your-random-token>"
services\sinhaspeech-modal\.venv\Scripts\modal.exe deploy services/sinhaspeech-modal/app.py
```

Modal outputs a web URL of the form:

```text
https://<workspace>--sinhaline-stt-whisper-web.modal.run
```

Set `SINHASPEECH_API_URL` to `<url>/transcribe` and `SINHASPEECH_API_TOKEN` to the same token in `.env.local` and Vercel.

## Smoke Test (`curl`)

```powershell
# Health check (first call after idle triggers cold start ~15-30s)
curl.exe -H "Authorization: Bearer <token>" https://<workspace>--sinhaline-stt-whisper-web.modal.run/health

# Transcribe a clip
curl.exe -H "Authorization: Bearer <token>" `
  -F "file=@bench/clips/hf_02_slow_clear.wav;type=audio/wav" `
  -F "language=si" `
  https://<workspace>--sinhaline-stt-whisper-web.modal.run/transcribe
```

## Generate a `.webm` Test Clip Remotely

If you do not have `ffmpeg` installed locally, you can convert a local `.wav` clip into `audio/webm;codecs=opus` using the Modal helper:

```powershell
services\sinhaspeech-modal\.venv\Scripts\modal.exe run services/sinhaspeech-modal/app.py --clip bench/clips/hf_05_fast_casual.wav
```

## Cost & Spend Controls

- **GPU rate:** Modal T4 GPUs cost approximately **\$0.59/hr** while a container is active.
- **Scale-to-zero:** `scaledown_window=300` keeps the container warm for 5 minutes after the last request, then scales to zero (\$0 while idle). `max_containers=1` caps concurrent GPU instances to 1.
- **Free credits & caps:** Modal provides monthly free compute credits (typically \$30/mo on Starter). **Set a hard workspace spend limit** in the Modal dashboard (`Settings → Billing`) before sharing the app.
