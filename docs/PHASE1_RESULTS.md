# Phase 1 Speech Benchmark Results

> **Dataset Tested:** 15 public Sinhala WAV clips pulled from `SinhaSpeech/sinhala-asr-data` (`default/test`, `linga=8`, `openslr=7`) using [fetch-samples.ts](../bench/fetch-samples.ts).

## Summary Comparison

| Engine | Clips OK | Micro-CER (Primary) | Micro-WER | `p50` Latency | `p90` Latency | Hosting Model |
|---|---:|---:|---:|---:|---:|---|
| **`SinhaSpeech/whisper-small-sinhala-run12-best`** *(Colab T4 GPU)* | **15 / 15** | **1.2%** | **10.0%** | **1,321 ms** | **2,617 ms** | Dedicated GPU / inference endpoint (`SINHASPEECH_API_URL`) |
| **`gemini-3.5-flash-lite`** *(after prompt & 503 retry fix)* | **15 / 15** | **17.1%** | **47.1%** | 8,573 ms | 17,433 ms | Serverless `$0` API (`GEMINI_API_KEY`) |
| `gemini-3.5-flash-lite` *(initial baseline before fix)* | 12 / 15 | 16.7% | 42.3% | 3,814 ms | 10,486 ms | Had 3 `503` errors and 1 Telugu script drift (`hf_06`) |
| `gemini-3.5-transcribe` *(3-clip probe)* | 3 / 3 | 40.7% | 72.7% | 2,032 ms | 2,045 ms | Fast, but drifted to Kannada on `hf_03` |
| `gemini-3.8-flash` | 0 / 4 *(cancelled)* | — | — | >45,000 ms | — | Timed out at 45s on first 4 clips |

## Key Conclusions Driving Phase 2

1. **Swappable STT by Design:** `gemini-3.5-flash-lite` runs `$0` on Vercel Hobby serverless functions (`gemini-flash-audio`) and handles `slow_clear` clips well (**9.2% CER**), while `SinhaSpeech/whisper-small-sinhala-run12-best` delivered **1.2% CER** and **2.6s `p90`** on Colab T4 GPU. Phase 2 ships **both** behind `SpeechToText` (`gemini-flash-audio` as the `$0` serverless default + `sinhaspeech-http` via `SINHASPEECH_API_URL`).
2. **Real Phone Clips Next:** Because the 15 baseline clips were pure Sinhala from `SinhaSpeech/sinhala-asr-data`, real Android `.webm` recordings (especially **Singlish** + **noisy** tuk-tuk/café clips) remain the tie-breaker using [colab_sinhaspeech_bench.ipynb](../bench/colab_sinhaspeech_bench.ipynb) (`MODE = "upload"`) and `npm run bench`.
3. **Prominent Edit & Re-translate UX:** Because short/fast Sinhala speech can still misrecognize words, Phase 2 keeps the Sinhala transcript visible with one-tap **"Edit & Re-translate"**, **"Re-record"**, and `isUncertain` warnings.
