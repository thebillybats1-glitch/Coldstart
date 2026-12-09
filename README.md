# Sinhala Conversation Translator (v1)

A mobile-first web app (PWA) for **Android (Chromium-based browsers)** that helps an English speaker follow and participate in spoken Sinhala conversations:

1. Hold-to-record spoken Sinhala (or mixed Sinhala–English / "Singlish").
2. View the **Sinhala transcript** + **natural English translation** (with conversation context).
3. Pick from **2–3 short suggested English replies** or write your own.
4. Show or read aloud the reply in **large Sinhala script** (with optional **Singlish** guide).

## Project Status

- **Phase 0 (Complete):** Architecture & Phase 1 speech benchmark plan approved.
- **Next — Phase 1:** Build the speech recognition test bench (`npm run bench`) to measure real-world Sinhala accuracy across free-tier engines (`Groq Whisper v3`, `Groq Whisper v3 Turbo`, `Google Gemini Flash Audio`, and optional `Azure Speech F0`) before building the web app.

## Documentation

- [Architecture & Cost Estimates](docs/ARCHITECTURE.md)
- [Phase 1 Speech Test Plan](docs/TEST_PLAN.md)
- [Ground Truth Template](bench/ground_truth.example.json)

## Prerequisites (Before Phase 1)

1. **Node.js LTS** (`node` & `npm`)
2. **Free API keys** stored in `.env.local` (never commit `.env.local` or personal audio clips to git):
   - `GROQ_API_KEY` from [console.groq.com](https://console.groq.com)
   - `GEMINI_API_KEY` from [aistudio.google.com](https://aistudio.google.com)
   - *(Optional)* `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` (Azure for Students F0 free tier)
