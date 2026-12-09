# Sinhaline — Sinhala Conversation Translator (v1)

A mobile-first web app (PWA) for **Android (Chromium-based browsers)** that helps an English speaker (such as an international student or tourist in Sri Lanka) follow and participate in spoken Sinhala & Singlish conversations:

1. Hold-to-record spoken Sinhala (or mixed Sinhala–English / "Singlish").
2. View the **Sinhala transcript** + **natural English translation** (with conversation context).
3. Pick from **2–3 short suggested English replies** or write your own.
4. Show or read aloud the reply in **large Sinhala script** (with optional **Singlish** guide).

## Project Status

- **Phase 0 (Complete):** Architecture & Phase 1 speech test plan approved.
- **Phase 1 (Complete):** Speech benchmark CLI (`npm run bench`), Sinhala NFC CER/WER metrics, Colab benchmark notebook, and 15-clip baseline results recorded in [Phase 1 Results](docs/PHASE1_RESULTS.md).
- **Phase 2 (Complete & Deployed):** Mobile-first React + Tailwind frontend (`src/`) + backend serverless API (`api/`, `lib/api/`, `lib/llm/`, `lib/stt/`) with swappable STT (`gemini-flash-audio` default, optional `sinhaspeech-http`, Groq, Azure) and swappable LLM (`gemini` default, optional `anthropic`), deployed and verified live on Vercel.

## Documentation

- [Architecture & Cost Estimates](docs/ARCHITECTURE.md)
- [Phase 1 Speech Test Plan](docs/TEST_PLAN.md)
- [Phase 1 Benchmark Results](docs/PHASE1_RESULTS.md)
- [Colab Whisper Benchmark Notebook](bench/colab_sinhaspeech_bench.ipynb)
- [Environment Template](.env.example)

## Quick Start

1. **Install dependencies** (requires Node.js LTS):

   ```bash
   npm install
   ```

2. **Configure environment variables** in `.env.local` (copy `.env.example` → `.env.local`; never commit `.env.local` to git):
   - `GEMINI_API_KEY` (supports comma-separated keys for round-robin rotation + automatic retry)
   - *(Optional)* `SINHASPEECH_API_URL` if running a hosted `SinhaSpeech` Whisper endpoint
   - *(Optional)* `ANTHROPIC_API_KEY` + `LLM_PROVIDER=anthropic` to use Claude instead of Gemini for translation
   - *(Optional)* `APP_ACCESS_CODE` to lock `/api/*` routes on a public deployment

3. **Run the mobile web app locally** (frontend + `/api/*` dev middleware):

   ```bash
   npm run dev
   ```

4. **Typecheck, unit tests, and production build:**

   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

5. **Speech Benchmark CLI (Phase 1):**

   ```bash
   npm run bench:fetch-samples -- --count 15
   npm run bench -- --dry-run
   npm run bench
   ```
