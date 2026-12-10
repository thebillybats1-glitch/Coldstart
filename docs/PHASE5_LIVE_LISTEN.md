# Phase 5: Hands-Free Live Listen Mode & Transport Architecture Decision

> **Status:** Implemented in `src/`, `lib/stt/gemini.ts`, `lib/llm/prompts.ts`, and `lib/api/handlers.ts`.

## 1. Architecture & Routing Decision

Sinhaline uses a **hybrid engine routing split** paired with **Browser VAD + Pipelined Chunked `/api/transcribe`**:

| Mode | Default STT Engine | Why |
|---|---|---|
| **Hold-to-Record (Default)** | `sinhaspeech-http` (Modal T4 GPU, auto-fallback to `gemini-flash-audio`) | Delivers **1.2% CER / 10.0% WER** on spoken Sinhala while keeping Modal T4 active only during intentional push-to-talk turns. |
| **Live Listen (Hands-Free)** | `gemini-flash-audio` (`languageHint=si-en-live`) | Avoids waking up Modal T4 during continuous hands-free sessions (**\$0 Modal credits spent**), and leverages Gemini's native bilingual audio understanding to **separate overlapping English and Sinhala speech** (`[SI]` / `[EN]`). |

### Why Chunked Browser-VAD over Streaming WebSocket / Gemini Live (`BidiGenerateContent`)?

| Dimension | Browser VAD + Chunked `/api/transcribe` **(Chosen)** | Streaming WebSocket / Gemini Live |
|---|---|---|
| **Vercel Hosting Compatibility** | **Native fit** on existing Vercel Serverless Hobby functions (`/api/transcribe`, `/api/translate-and-suggest`) with zero extra backend infrastructure | Vercel Serverless Functions do **not** support persistent inbound WebSockets; requires a separate stateful proxy or `v1alpha` ephemeral tokens |
| **Cost & Quota During Silence** | **\$0 during silence** — browser VAD only uploads detected speech utterances | Continuous PCM streaming consumes audio input tokens (~32 tokens/sec) even during pauses and has ~10–15 min session limits |
| **Overlapping EN + SI Speech** | Non-blocking PCM capture + 2× concurrent `/api/transcribe` + 350 ms tail overlap on 12 s splits + explicit `[SI]` / `[EN]` separation prompt on `gemini-flash-audio` & translator LLM | Native streaming bilingual audio, **but** a single phone mic still cannot physically separate simultaneous speakers into isolated audio channels |
| **Modal Credit Preservation** | Live Listen never triggers `/api/warmup` or hits `sinhaspeech-http`; Hold-to-Record keeps `sinhaspeech-http` as default | Would bypass SinhaSpeech entirely if used as sole path |

The client queue is isolated behind a narrow [`LiveListenTransport`](../src/lib/live-queue.ts) interface, so a streaming Gemini Live WebSocket transport can still be plugged in later without rewriting the UI or turn lifecycle.

---

## 2. Implementation Overview

### A. Pure Browser VAD & 16 kHz Mono WAV Encoder ([`src/lib/vad.ts`](../src/lib/vad.ts))

- Encodes each finalized utterance as a self-contained **16 kHz mono 16-bit PCM WAV (`audio/wav`, ~32 KB/s)** instead of slicing `MediaRecorder` WebM chunks (which lack container headers after chunk 0 and trigger `415 Unsupported Format`).
- Adaptive ambient noise-floor tracking with hysteresis thresholds and 3 presets: **`Quiet`**, **`Normal` (`balanced`)**, and **`Noisy`** (tuk-tuk/street).
- `400 ms` pre-speech ring buffer (prevents clipped first syllables), `140 ms` onset confirmation + `450 ms` min speech filter (rejects taps/coughs), `950 ms` silence hangover, and `12 s` max segment splits with `350 ms` tail overlap.

### B. Live Mic Capture Session ([`src/lib/live-audio.ts`](../src/lib/live-audio.ts))

- `105 Hz` high-pass `BiquadFilterNode` strips wind and tuk-tuk engine rumble before VAD and WAV encoding.
- Inline Blob-URL `AudioWorkletNode` with automatic fallback to `ScriptProcessorNode`.
- Auto-mutes/resets while browser `speechSynthesis` is reading aloud, and acquires best-effort Screen Wake Lock (`navigator.wakeLock`) on Android.

### C. Overlapping English & Sinhala Prompt Separation ([`lib/stt/gemini.ts`](../lib/stt/gemini.ts), [`lib/llm/prompts.ts`](../lib/llm/prompts.ts))

- Live Listen sends `engine=gemini-flash-audio&languageHint=si-en-live` to `/api/transcribe`.
- `GeminiFlashAudioAdapter` instructs Gemini to separate overlapping or rapidly alternating speech onto distinct `[SI]` and `[EN]` lines while enforcing strict Sinhala Unicode + English Latin output (no Telugu/Kannada/Tamil drift).
- `buildTranslateAndSuggestPrompts` preserves separated `[SI]` and `[EN]` speech cleanly (`Sinhala: ...` / `English: ...`) in `englishText` while tailoring `suggestedReplies` to respond to the Sinhala speaker.

### D. Pipelined Live Queue & Mobile UX ([`src/lib/live-queue.ts`](../src/lib/live-queue.ts), [`src/App.tsx`](../src/App.tsx), [`src/components/ConversationScreen.tsx`](../src/components/ConversationScreen.tsx), [`src/components/SettingsScreen.tsx`](../src/components/SettingsScreen.tsx))

- Runs up to **2 concurrent `/api/transcribe`** requests while serializing `/api/translate-and-suggest` in strict arrival order so each turn sees the previous turn's translated context.
- Filters empty, punctuation-only, and bare `[SI]`/`[EN]` tag artifacts silently; caps backlog at `maxPending = 4`; halts cleanly on `401` auth errors.
- Clean **`Hold to Talk` | `Live Listen`** switcher, live audio level meter, one-tap **Pause / Resume**, inline sensitivity pills, progressive thread bubbles (`Live · Transcribing speech...` → Sinhala transcript + `Translating to English...` → final translation), and automatic mic stop on screen navigation, tab hide/lock, offline, conversation switch, or data clear.
