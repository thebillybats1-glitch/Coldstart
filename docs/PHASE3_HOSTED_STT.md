# Phase 3: Hosted SinhaSpeech Whisper on Modal

> **Status:** Complete & deployed (`sinhaspeech-http` active as default STT engine, with automatic `gemini-flash-audio` fallback).

## Architecture

1. **Modal T4 GPU Service ([app.py](../services/sinhaspeech-modal/app.py)):**
   - Serves [`SinhaSpeech/whisper-small-sinhala-run12-best`](https://huggingface.co/SinhaSpeech/whisper-small-sinhala-run12-best) in `fp32` (`chunk_length_s=30`, `language="sinhala"`, `task="transcribe"`), matching the Phase 1 Colab benchmark.
   - Bakes model weights into the container image (`HF_HUB_CACHE=/models`) so cold starts only boot CUDA and load weights from disk.
   - Uses `ffmpeg` to decode incoming `audio/wav`, `audio/webm` (Android Chrome), and `audio/mp4` (iOS Safari) uploads into 16 kHz mono `f32le` PCM.
   - Exposes `GET /health` and `POST /transcribe`, both protected by `Authorization: Bearer <SINHASPEECH_API_TOKEN>` (`hmac.compare_digest`).
   - Scales to zero after 5 minutes idle (`scaledown_window=300`, `max_containers=1`).

2. **Backend Resilience & Fallback ([handlers.ts](../lib/api/handlers.ts), [sinhaspeech.ts](../lib/stt/sinhaspeech.ts)):**
   - `SinhaSpeechHttpAdapter` supports configurable `timeoutMs` (`SINHASPEECH_TIMEOUT_MS`, default `30000`) and `warmup()` against `/health` (`SINHASPEECH_HEALTH_URL` or derived from `SINHASPEECH_API_URL`).
   - In auto-engine mode (no explicit `?engine=` parameter), if `sinhaspeech-http` fails with `NETWORK_ERROR`, `SERVER_ERROR`, `RATE_LIMIT`, `AUTH_ERROR`, or `EMPTY_RESPONSE` and `gemini-flash-audio` is configured, `/api/transcribe` logs a warning and automatically retries with `gemini-flash-audio` (returning `fallbackFrom: "sinhaspeech-http"`).
   - Explicit `?engine=sinhaspeech-http` selections preserve strict error reporting with no fallback.

3. **Cold-Start Mitigation ([api/warmup.ts](../api/warmup.ts), [App.tsx](../src/App.tsx)):**
   - `POST /api/warmup` (protected by `APP_ACCESS_CODE` and a 10 req/min rate limit) pings Modal `/health`.
   - The frontend triggers a throttled (120 s) best-effort warmup on app load, tab visibility return, and record button press, and updates the status indicator to `"Waking up speech engine (first use can take ~20s)..."` if transcription takes longer than 6 seconds.

## 15-Clip Benchmark Comparison

> **Dataset:** Exact same 15 public Sinhala WAV clips from `SinhaSpeech/sinhala-asr-data` (`default/test`) used in [Phase 1 Results](PHASE1_RESULTS.md).

| Engine / Environment | Clips OK | Micro-CER | Micro-WER | `p50` Latency | `p90` Latency | Notes |
|---|---:|---:|---:|---:|---:|---|
| `SinhaSpeech` *(Colab T4 local)* | 15 / 15 | 1.2% | 10.0% | 1,321 ms | 2,617 ms | Phase 1 notebook reference |
| **`sinhaspeech-http` *(Modal T4, Run 1)*** | **15 / 15** | **1.2%** | **10.0%** | **2,019 ms** | **3,235 ms** | End-to-end Sri Lanka → Modal US-East |
| **`sinhaspeech-http` *(Modal T4, Run 2 warm)*** | **15 / 15** | **1.2%** | **10.0%** | **1,881 ms** | **2,690 ms** | Warm container end-to-end |
| `gemini-3.5-flash-lite` *(Serverless `$0`)* | 15 / 15 | 17.1% | 47.1% | 8,573 ms | 17,433 ms | Active automatic fallback |

### Modal T4 Category Breakdown (Warm Run)

- `slow_clear`: **0.6% CER** / **3.0% WER**
- `fast_casual`: **0.0% CER** / **0.0% WER**
- `short_numbers_names`: **4.4% CER** / **35.3% WER**

Additionally, `audio/webm` (`libopus` 24 kbps mono) conversion and `/transcribe` execution were verified on Modal with `hf_05_fast_casual.webm`.

## Cost & Spend Controls

- Modal T4 GPU usage is billed at roughly **\$0.59/hr** while a container is active and **\$0** while scaled to zero (`scaledown_window=300`, `max_containers=1`).
- Usage is covered first by Modal's monthly **\$30.00** free credits, and the workspace has a **\$42.50** usage limit configured.

## Caveat & Next Step

All 15 baseline clips come from the public `SinhaSpeech/sinhala-asr-data` test split (pure Sinhala). Real Android `.webm` phone clips with **Singlish** code-switching and **noisy** tuk-tuk/café environments remain the true tie-breaker between `sinhaspeech-http` and `gemini-flash-audio`.
