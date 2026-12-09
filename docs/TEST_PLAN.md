# Phase 1 Test Plan: Sinhala Speech Recognition Benchmark

> **Purpose:** Measure real-world Sinhala speech-to-text (STT) accuracy, latency, format compatibility, and cost across candidate engines **before** committing to an STT provider or building the mobile web app.

---

## 1. Non-Negotiable Rule

We do **not** assume any speech engine works well for spoken Sinhala or Singlish until we measure it against real phone recordings and verify the numbers in this test bench.

---

## 2. Candidate Engines to Evaluate

Because we are optimizing for **zero/low-resource development**, Phase 1 prioritizes free-tier speech engines that require **no credit card** upfront. Every candidate implements the shared `SpeechToText` TypeScript interface so engines can be toggled on/off via `.env` (only engines with configured keys run) and reused directly in Phase 2:

| Adapter ID | Provider / Model | Free Tier & Cost | Language Hint / Mode | Why Include It |
|---|---|---|---|---|
| `groq-whisper-v3` | Groq (`whisper-large-v3`) | **Free:** 2,000 req/day, 8 hrs audio/day, **no card** (Paid: `$0.111/hr`) | Hint `"si"` | Top open multilingual Whisper model with ultra-fast inference and generous free tier |
| `groq-whisper-turbo` | Groq (`whisper-large-v3-turbo`) | **Free:** 2,000 req/day, 8 hrs audio/day, **no card** (Paid: `$0.04/hr`) | Hint `"si"` | Even faster/cheaper variant; worth testing whether Sinhala accuracy holds up vs full `v3` |
| `gemini-flash-audio` | Google Gemini AI Studio (`gemini-2.5-flash` / `gemini-3.8-flash` via `GEMINI_MODEL`) | **Free:** rate-limited, **no card** *(free-tier data may be used by Google to improve models)* | Native Sinhala + English mixed prompt | Potentially strongest on Sinhala–English "Singlish" code-switching and native `webm`/`mp4` handling |
| `azure-speech` *(optional)* | Azure AI Speech (`si-LK`) | **Free F0 tier:** 5 hrs/mo free (available via Azure for Students without card) | `si-LK` (and auto-detect `si-LK` + `en-US`) | Dedicated regional `si-LK` recognizer if Azure for Students is available |

> **Future-ready adapters:** Google Cloud STT V2 (`google-chirp`) and OpenAI (`openai-transcribe`) can be plugged into the same `SpeechToText` interface later if paid credits become available.

---

## 3. Test Dataset Design (20+ Real Clips)

Record **20 clips** (each **5–20 seconds** long) across **5 real-life categories** (4 clips per category):

| Category | # Clips | What to Capture |
|---|---|---|
| `1_slow_clear` | 4 | Slow, clear spoken Sinhala in a quiet room (baseline best-case). |
| `2_fast_casual` | 4 | Natural everyday speed, casual Colombo slang, dropped endings/contractions. |
| `3_singlish_mixed` | 4 | Sinhala sentences with everyday English words mixed in (e.g., *"bus එක miss වුණා"*, *"next week rent එක ගෙවන්නම්"*). |
| `4_noisy` | 4 | Background fan/AC, street/tuk-tuk noise, or café chatter. |
| `5_short_numbers_names` | 4 | Short 1–3 word replies, times, prices, phone numbers, and Sri Lankan names/places (where missing 1 word like *"නෑ"* flips the meaning). |

### Recording Checklist

1. **Use your actual Android phone**, not a studio microphone — this matches real v1 conditions.
2. **Test real Android formats:** Capture `.webm` (from Android Chromium `MediaRecorder`) or `.m4a`/`.ogg`/`.wav` (from your phone's Voice Recorder app) so we verify the winning engine handles Android audio smoothly.
3. **Involve native Sinhala-speaking testers:** Have your capable native testers record natural casual Sinhala & Singlish clips (with verbal consent) and score **Meaning Preservation (1–5)** on the benchmark output report.
4. **Keep clips short and non-sensitive (5–20s):** Because Phase 1 uses free-tier APIs, keep benchmark sentences realistic (e.g., directions, rent, food, transit, small talk) without real passwords, bank details, or private addresses.

### Folder Layout & Ground Truth File

```text
bench/
├── clips/
│   ├── 01_slow_clear_01.webm
│   ├── 02_fast_casual_01.m4a
│   └── ... (20+ audio files)
├── ground_truth.json
└── results/
    ├── 2026-12-10_14-30.md
    └── 2026-12-10_14-30.json
```

**Why `ground_truth.json` instead of `.csv`?** On Windows, Microsoft Excel often corrupts Sinhala Unicode text when saving `.csv` files. A UTF-8 `.json` file preserves Sinhala characters reliably and lets us store extra context per clip.

Example `bench/ground_truth.json` entry:

```json
[
  {
    "id": "01_slow_clear_01",
    "file": "clips/01_slow_clear_01.webm",
    "category": "slow_clear",
    "speaker": "speaker_a",
    "format": "webm",
    "referenceSinhala": "ඔයා හෙට උදේ කීයටද එන්නේ",
    "expectedMeaningEn": "What time are you coming tomorrow morning?",
    "notes": "Quiet room, phone held ~30cm away"
  }
]
```

---

## 4. Metrics & Scoring Methodology

### Automated Metrics (Computed by the Test Bench)

1. **WER (Word Error Rate):**
   $$\text{WER} = \frac{S + I + D}{N}$$
   Where $S$ = substituted words, $I$ = inserted words, $D$ = deleted words, and $N$ = total words in your reference transcript. Lower is better (`0%` = exact match).

2. **CER (Character Error Rate) — Primary Script Metric:**
   Same edit-distance formula measured character-by-character instead of word-by-word.
   - **Why CER matters for Sinhala:** Spoken Sinhala frequently joins or splits suffixes (e.g., *"එකක්"* vs *"එක ක්"* or vowel modifiers). WER can score a nearly-readable transcript as `50%+` wrong because of one space, while CER accurately reflects how close the recognized Sinhala script really is.

3. **Text Normalization Before Scoring:**
   Before computing WER/CER, both reference and predicted text are normalized consistently:
   - Unicode **NFC normalization** (critical for Sinhala combined vowel signs / *pillam* and zero-width joiners).
   - Strip punctuation (`.,?!;:"'()`) and collapse repeated spaces.
   - Lowercase Latin characters (so `"Bus"` and `"bus"` match fairly in Singlish clips).

4. **Latency (`p50` and `p90` in ms):**
   Wall-clock time from sending the audio file to receiving the transcript. `p90` tells us how slow the worst 10% of turns feel in a real conversation.

5. **Cost per Clip & Projected Cost per Audio Hour ($):**
   Calculated from clip duration (or token count) using each engine's published rate.

6. **Reliability & Format Compatibility:**
   Percentage of clips that succeed cleanly without API errors, empty transcripts, or unsupported-format failures across both `webm` and `mp4/m4a`.

### Human Metric (Manual Check on the 20 Clips)

7. **Meaning Preservation Score (1–5):**
   After the tool generates `bench/results/<timestamp>.md`, a Sinhala speaker (or you checking the English translation of each output) rates each clip from **1 to 5**:
   - **5:** Exact meaning preserved (even if Singlish was spelled in English or Sinhala script, e.g., `"bus"` vs `"බස්"`).
   - **4:** Minor wording/spelling error, but a listener/LLM gets the right meaning.
   - **3:** Partial meaning; needs a quick manual edit in Turn Detail.
   - **2:** Confusing / key noun, number, or negation lost.
   - **1:** Nonsense, wrong language, or opposite meaning.

---

## 5. Phase 1 Test Bench Tool Design

- **Format:** Lightweight **Node.js + TypeScript CLI** (`npm run bench`) rather than a throwaway web UI.
  - **Why:** Faster to build, zero UI throwaway code, and directly builds & tests the exact backend `SpeechToText` adapter files (`groq-whisper-v3`, `groq-whisper-turbo`, `gemini-flash-audio`, and optional `azure-speech`) we will ship in Phase 2.
- **Safety Features:**
  - Dry-run mode (`npm run bench -- --dry-run`) validates `ground_truth.json`, checks all audio files exist, and prints estimated cost **before** spending any API credits.
  - `--only <engine>` and `--limit <n>` flags so you can test 2 clips first before running all 20.
- **Outputs:**
  1. Clean summary table in the terminal (overall scores per engine + breakdown by the 5 categories).
  2. Timestamped Markdown report (`bench/results/<timestamp>.md`) showing side-by-side `Reference` vs `Engine Output` for every clip so a Sinhala speaker can score Meaning (1–5) easily.
  3. Raw JSON report (`bench/results/<timestamp>.json`) for future comparisons.
- **Unit Tests (Vitest):**
  - WER/CER math and Sinhala NFC Unicode normalization edge cases.
  - Adapter parsing tests using mocked API responses (no network calls needed for `npm test`).

---

## 6. Decision Rubric & Go / No-Go Gate

At the end of Phase 1, rank engines using these weights:

- **Accuracy (CER + Meaning Preservation Score):** `50%`
- **Singlish / Code-Switching Performance (Category 3):** `20%`
- **Latency (`p90` speed):** `15%`
- **Cost & Native `webm` + `mp4` Format Support:** `15%`

### Phase 1 Gate Outcomes

| Gate Status | Criteria | Next Action |
|---|---|---|
| **Green (Go)** | Best engine achieves **Meaning >= 4.0 / 5**, **CER <= 20%**, and **`p90` latency <= 4,000 ms** | Lock in the winning engine as default (keep second-best as backup option in Settings) and start **Phase 2**. |
| **Yellow (Go with Extra Guardrails)** | Best engine achieves **Meaning 3.0 – 3.9 / 5** | Proceed to Phase 2, make the **"Edit & Re-translate"** flow and **"Uncertain transcript"** warning prominent, and test passing audio context hints. |
| **Red (Architecture Pivot)** | All traditional STT engines score **Meaning < 3.0 / 5** | **Do not build Phase 2 yet.** Run a quick follow-up benchmark testing **direct multimodal audio-to-translation** (one model listens to audio and outputs Sinhala transcript + English meaning together) and review options with you first. |

---

## 7. Free API Key Setup Checklist (No Credit Card Required)

Before running `npm run bench` in Phase 1, grab free keys for the engines you want to test and place them in `.env.local` (never commit `.env.local` to git):

1. **Groq (`GROQ_API_KEY`):** Sign up at [console.groq.com](https://console.groq.com) → API Keys → Create API Key.
2. **Google AI Studio (`GEMINI_API_KEY`):** Sign in at [aistudio.google.com](https://aistudio.google.com) → Get API key → Create API key.
3. **Azure AI Speech *(optional)* (`AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`):** Available via [Azure for Students](https://azure.microsoft.com/en-us/free/students/) using the **F0 Free Tier** (5 hours/month free).
