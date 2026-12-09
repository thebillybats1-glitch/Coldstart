# Architecture: Sinhaline — Sinhala Conversation Translator (v1)

> **Status:** Phase 0 Approved — Ready for Phase 1 (Standalone Repo: `Sinhaline`)  
> **Target:** Mobile-first web app (PWA) for an English speaker following and participating in spoken Sinhala conversations (primary browser target: **Android Chromium**).

---

## 1. Overview & Goals

Sinhaline (Sinhala Conversation Translator) helps an English speaker follow a live spoken Sinhala conversation and respond naturally without needing to read or type Sinhala fluently.

### The 5-Step Push-to-Talk Loop

1. **Record:** Hold a large button while the other person speaks Sinhala (or mixed Sinhala–English / "Singlish"). Release to stop.
2. **Transcribe & Translate:** The backend turns the audio into **Sinhala text**, then translates it into **natural English** using the last 6–10 conversation turns as context.
3. **Suggest Replies:** Along with the translation, the app shows **2–3 short English reply chips** tailored to what was just said.
4. **Reply in Sinhala:** Tapping a chip (or typing/editing a custom reply) opens a large, readable **Sinhala script** card to show the other person, plus an optional **Singlish** (English-letter) phonetic guide so you can read it aloud.
5. **Carry Context Forward:** Every turn stays on screen in your local conversation history so pronouns, short answers, and follow-up questions keep making sense.

### Core Architectural Principle

**Speech recognition is the riskiest link.** Spoken Colombo Sinhala includes rapid contractions and English loanwords ("Singlish"). Therefore, **Phase 1 builds a small measurement test bench first** to measure real-world accuracy, latency, and cost across candidate speech engines before locking in a speech provider or building the full app.

### Version 1 Scope vs. Out of Scope

| In Scope (v1) | Out of Scope (v1) |
|---|---|
| Single user, one device, no login/accounts | User accounts, cloud sync, or conversation sharing |
| Push-to-talk ("record, then translate") | Always-on live streaming captions while someone talks |
| Spoken Sinhala + mixed Sinhala–English ("Singlish") | Languages other than Sinhala and English |
| English translation, 2–3 reply chips, custom English → Sinhala reply | Translating WhatsApp or external chat apps directly |
| Local on-device history (`localStorage` / optional `IndexedDB`) | Server-side database or audio archiving by default |
| Installable mobile-first PWA (`360px+` width) | Native iOS/Android app store builds |
| *(Optional Phase 6 stretch)* Sinhala text-to-speech playback | Full multi-speaker voice cloning or offline translation |

---

## 2. Tech Stack & Rationale

Items marked **(Proposed Update)** refine the initial project brief to improve latency, security, iOS/Android compatibility, and cost.

| Area | Choice | Plain-Language Reason | Notes / Proposed Updates |
|---|---|---|---|
| **Frontend** | React + TypeScript + Vite + Tailwind CSS | Fast to build, strict type safety, great mobile utility classes, works cleanly down to `360px` width. | Primary target: **Android (Chromium-based browser)** using `audio/webm;codecs=opus`, with lightweight iOS `audio/mp4` fallback. Add `vite-plugin-pwa` in Phase 6 so it installs to the home screen. Load **Noto Sans Sinhala** web font with `"Iskoola Pota", sans-serif` fallback. |
| **Backend** | Vercel Serverless Functions (TypeScript) — **Vercel Free (Hobby) plan** | Selected free tier with zero server maintenance; keeps all API keys strictly off the phone. | Netlify Functions remains a compatible fallback. Note: Vercel Hobby enforces a **4.5 MB request body limit**, so we cap recordings at ~60 seconds (~1–3 MB compressed audio). |
| **Access Protection** | **(Proposed Update)** Shared `APP_ACCESS_CODE` + rate/size limits | No user accounts in v1, but a public API endpoint without protection can be discovered and abused by bots. | User enters a short access code once in Settings (sent in `X-App-Code` header), paired with per-IP rate limits and audio size caps. |
| **Speech-to-Text (STT)** | Swappable `SpeechToText` adapter | Keeps the app independent of any single speech vendor so we can pick the winner from Phase 1 data. | **Zero/low-resource benchmark candidates (Phase 1):** **Groq** (`whisper-large-v3` & `whisper-large-v3-turbo` — free tier, 8 hrs/day, no card), **Google Gemini AI Studio** (`gemini-2.5-flash` / `gemini-3.8-flash` via `GEMINI_MODEL` — free tier, no card, strong Singlish candidate; free-tier privacy caveat applies), and **Azure AI Speech** (`si-LK` F0 free tier, 5 hrs/mo free via Azure for Students). Google Cloud STT V2 (Chirp 2/3) and OpenAI (`gpt-4o-mini-transcribe` / `gpt-transcribe`) remain supported via the `SpeechToText` interface if keys are added later. |
| **LLM (Translation, Replies, Sinhala Output)** | Anthropic API (`claude-sonnet-5-5`), Zod-validated JSON *(swappable LLM adapter)* | Understands casual spoken Sinhala, Singlish slang, and multi-turn context far better than word-for-word translation. | `claude-sonnet-5-5` is the planned default (paid API, no free tier), kept behind a small LLM adapter so a free-tier option (e.g., Google Gemini AI Studio) or budget option (`claude-haiku-5-5`) can be swapped in if a `$0` v1 stack is preferred. |
| **Validation** | Zod | Guarantees the LLM returns the exact JSON fields the UI expects; retries once on bad output before showing a friendly error. | Applied to **every** LLM endpoint (including `/api/to-sinhala`). |
| **On-Device Storage** | `localStorage` first; `IndexedDB` only if audio saving is enabled | `localStorage` is simple and easily stores thousands of text-only turns (<1 MB total). | **(Proposed Update)** Add `IndexedDB` (via `idb-keyval`) in Phase 6 *only* if the user opts in to saving audio clips, because audio files quickly exceed `localStorage`'s ~5 MB limit. |
| **Testing** | Vitest | Fast unit tests for WER/CER scoring math, STT adapters (with mocked HTTP responses), prompt builders, and Zod schemas. | Run locally via `npm test`. |

**Hard Security Rule:** All API keys (`ANTHROPIC_API_KEY`, STT credentials, `APP_ACCESS_CODE`) live strictly in backend environment variables (`.env.local` locally, Vercel project settings in production). Never ship keys to the browser or commit them to git.

---

## 3. Screen Map & Mobile UX

### Screen Navigation Flow

```mermaid
flowchart LR
    Conv["Conversation Screen (Main)"] -->|"Tap a turn"| Detail["Turn Detail Sheet"]
    Conv -->|"Tap reply chip or Write Reply"| Reply["Reply Composer"]
    Conv -->|"Top-left menu"| History["History Screen"]
    Conv -->|"Top-right gear"| Settings["Settings Screen"]
    Detail -->|"Edit text & Re-translate"| Conv
    Detail -->|"Re-record"| Conv
    Reply -->|"Save to conversation"| Conv
    History -->|"Open or start new chat"| Conv
```

### Screen-by-Screen Purpose & Mobile Design Rules

| Screen | Purpose | Key Mobile Constraints (`360px+` first) |
|---|---|---|
| **Conversation** | Chat-style list of turns (`them` on left, `me` on right), first-use consent reminder, large **Hold to Record** button, 2–3 tappable reply chips, and subtle `"May contain errors"` note. | Bottom-anchored hold-to-record button (`>= 64px` tall) using Pointer Events (`onPointerDown` / `onPointerUp` / `onPointerCancel`) with `touch-action: none` and `user-select: none` so long-pressing never opens the mobile copy/context menu. |
| **Turn Detail** | Shows original Sinhala transcript, English translation, STT engine name, confidence/uncertainty badge, **"Edit & Re-translate"** button, and **"Re-record"** button. | Slide-up bottom sheet or clean sub-view; editable Sinhala text box keeps font size `>= 18px` for Sinhala script legibility. |
| **Reply Composer** | Pick a suggested chip or type custom English, choose tone/register (`casual` / `polite` / `formal`), see large readable **Sinhala script** + optional **Singlish** pronunciation guide, and tap **"Add to conversation"**. | High-contrast large card (`24px–32px` Sinhala font) designed to be readable at arm's length when showing the phone screen to another person. |
| **History** | Browse past conversations (sorted by `updatedAt`), start a new conversation with an optional context `note` (e.g., *"talking with my landlord"*), or delete old conversations. | Confirm before deleting; `48px+` tap targets on list items and delete buttons. |
| **Settings** | Pick STT engine, toggle **Show Singlish**, pick text size (`S / M / L`), toggle **Save audio clips** (OFF by default), enter `APP_ACCESS_CODE`, and **"Clear all data"**. | Clear plain-language privacy explanation next to audio toggle and Clear All Data button. |

### Cross-Browser Audio Capture (`MediaRecorder`)

Android Chrome and iOS Safari support different audio container formats. On startup, the frontend will detect the best supported MIME type in priority order:

1. `audio/webm;codecs=opus` (Android Chrome, Desktop Chrome/Edge)
2. `audio/mp4` (iOS Safari 14.3+)
3. Fallback to browser default `MediaRecorder` MIME type, sending the actual `Content-Type` header to `/api/transcribe` so the backend passes the right format metadata to the STT engine.

---

## 4. Data Flow & API Design

### Proposed Endpoint Optimization

Instead of making **two** separate sequential LLM calls after every incoming turn (`/api/translate` and then `/api/suggest`), we combine them into **`POST /api/translate-and-suggest`**, and include pre-generated `sinhala` + `singlish` inside each suggested reply chip:

- **Faster for the user:** Cuts ~1.5–2.5 seconds of waiting per turn on mobile data.
- **Cheaper:** Avoids sending the 6–10 turn conversation history twice (~40% lower LLM token cost).
- **Zero-latency chip taps:** Tapping a suggested reply opens the Reply Composer immediately with **0 extra API calls**. `/api/to-sinhala` is only called when the user types a custom English reply, edits a chip, or changes the tone/register (`casual` ↔ `polite` ↔ `formal`).

### End-to-End Sequence Diagram

```mermaid
sequenceDiagram
    actor User
    participant Phone as "Phone Browser (PWA)"
    participant API as "Serverless Backend"
    participant STT as "SpeechToText Adapter"
    participant LLM as "Anthropic Claude API"

    Note over User,Phone: 1. Incoming Sinhala Speech Loop
    User->>Phone: Hold button & record speaker
    User->>Phone: Release button (audio Blob)
    Phone->>API: POST /api/transcribe (audio + X-App-Code)
    API->>STT: transcribe(buffer, mimeType, languageHint)
    STT-->>API: sinhalaText, confidence, latencyMs
    API-->>Phone: 200 OK (Sinhala transcript shown immediately)

    Phone->>API: POST /api/translate-and-suggest (sinhalaText + last 6-10 turns + note)
    API->>LLM: Prompt with XML-wrapped transcript & history
    LLM-->>API: Strict JSON (englishText, isUncertain, suggestedReplies[])
    API-->>Phone: 200 OK (Zod-validated)
    Phone-->>User: Shows English translation + 2-3 tappable reply chips

    Note over User,Phone: 2A. Fast Reply (Tap a Chip)
    User->>Phone: Tap reply chip
    Phone-->>User: Opens Reply Composer instantly (0 network calls)

    Note over User,Phone: 2B. Custom / Edited Reply
    User->>Phone: Type custom English or switch register
    Phone->>API: POST /api/to-sinhala (englishText + register + last 6-10 turns)
    API->>LLM: Prompt for natural spoken Sinhala + Singlish
    LLM-->>API: Strict JSON (sinhalaText, singlishText)
    API-->>Phone: 200 OK (Zod-validated)
    Phone-->>User: Shows large Sinhala script + optional Singlish

    Note over User,Phone: 3. Edit & Re-translate Flow
    User->>Phone: Edit Sinhala text in Turn Detail
    Phone->>API: POST /api/translate-and-suggest (editedText + history)
    API-->>Phone: Updated English + refreshed reply chips
```

### Refined Backend Endpoints

| Endpoint | Input | Output (JSON) | Notes |
|---|---|---|---|
| `GET /api/health` | — | `{ ok: true, availableEngines: string[] }` | Confirms backend is up and which STT engines have keys configured. |
| `POST /api/transcribe` | Audio bytes (`audio/webm` or `audio/mp4`), `engine`, `languageHint` | `{ text, confidence?, engine, latencyMs }` | Enforces `<= 4 MB` audio limit and `X-App-Code` check. |
| `POST /api/translate-and-suggest` | `sinhalaText`, `history` (last 6–10 turns), `conversationNote?` | `{ englishText, isUncertain, uncertaintyNote?, suggestedReplies: SuggestedReply[] }` | Single combined LLM call; Zod-validated with 1 automatic retry. |
| `POST /api/to-sinhala` | `englishText`, `register` (`"casual" \| "polite" \| "formal"`), `history` (last 6–10 turns), `conversationNote?` | `{ sinhalaText, singlishText, register }` | Used when user writes a custom reply, edits a chip, or switches formality. |

### Refined Data Model (TypeScript)

Additions beyond Section 6 of the project brief are marked with `// NEW`:

```ts
export type Speaker = "them" | "me";
export type ReplyRegister = "casual" | "polite" | "formal"; // replaces/expands "short" for register

export interface Turn {
  id: string;
  speaker: Speaker;
  createdAt: string;              // ISO timestamp
  audioMs?: number;               // length of recording
  sinhalaText: string;            // transcript ("them") or generated Sinhala ("me")
  singlishText?: string;          // NEW: Latin-script phonetic guide for reading aloud
  englishText: string;            // translation ("them") or chosen English ("me")
  sttEngine?: string;             // which engine produced the transcript
  sttConfidence?: number;         // 0-1 if the engine provides it
  isUncertain?: boolean;          // NEW: true if STT or LLM flagged garbled/ambiguous input
  uncertaintyNote?: string;       // NEW: plain-language explanation of what seemed unclear
  userEdited?: boolean;           // true if user edited the Sinhala transcript
  originalSinhalaText?: string;   // NEW: preserves raw STT output before user edit
  register?: ReplyRegister;       // NEW: formality used for "me" turns
  status?: "transcribing" | "translating" | "ready" | "error"; // NEW: progressive UI state
  audioKey?: string;              // NEW: optional IndexedDB key (only if user enables saving audio)
}

export interface Conversation {
  id: string;
  title: string;
  startedAt: string;
  updatedAt: string;              // NEW: for sorting History by most recent activity
  defaultRegister: ReplyRegister; // NEW: defaults to "polite"
  turns: Turn[];
  note?: string;                  // e.g. "talking with my landlord"
}

export interface SuggestedReply {
  english: string;
  sinhala: string;
  singlish: string;               // NEW: enables instant read-aloud without an extra API call
  tone: "polite" | "casual" | "short";
}

/** Backend speech engine adapter (uses Node Buffer/Uint8Array instead of browser Blob). */
export interface SpeechToText {
  name: string;
  transcribe(
    audio: Uint8Array,
    mimeType: string,
    opts?: { languageHint?: "si" | "si-en" }
  ): Promise<{
    text: string;
    confidence?: number;
    latencyMs: number;
  }>;
}
```

---

## 5. Cost Estimate per Hour of Conversation

> **Important:** Estimates below are based on published late-2026 API pricing and are subject to provider changes. Always check provider dashboards and set monthly hard spending limits.

### Usage Assumptions (1 Hour of Real Push-to-Talk Conversation)

In a real two-way conversation lasting 1 hour on the clock, you are not recording continuously for 60 minutes (you spend time reading translations, thinking, and replying):

- **Recorded Sinhala audio:** **~30 minutes** across **~80 incoming turns** (average ~22 seconds per turn). *(We also show a 60-minute continuous-audio upper bound for reference.)*
- **LLM calls:**
  - **80** combined `translate-and-suggest` calls (~1,200 input tokens for prompt + last 8 turns, ~250 output tokens).
  - **25** custom `to-sinhala` calls (~900 input tokens, ~100 output tokens) — assuming the other ~55 replies tap pre-generated chips at **$0** extra LLM cost.

### Breakdown by Component

#### A. Speech-to-Text (STT) Cost per Hour of Conversation

| Engine | Published Rate | Est. Cost (30 min audio / 1 hr chat) | Upper Bound (60 min continuous audio) |
|---|---|---|---|
| **Groq (`whisper-large-v3` / `whisper-large-v3-turbo`)** | **Free tier: `$0.00`** (up to 8 hrs/day, 2,000 req/day, no card); Paid: `$0.04–$0.111/hr` | **$0.00** (free) / **$0.02–$0.06** (paid) | **$0.00** (free) / **$0.04–$0.11** (paid) |
| **Google Gemini AI Studio Flash (`GEMINI_MODEL`)** | **Free tier: `$0.00`** (rate-limited, no card; training caveat applies) | **$0.00** (free tier) | **$0.00** (free tier) |
| **Azure AI Speech (Standard, `si-LK`)** | Free F0 tier: **5 hrs/mo free**; Paid: `$1.00/hr` (`$0.0167/min`) | **$0.00** (free tier) / **$0.50** (paid) | **$1.00** (paid) |
| **Azure AI Speech (Fast Transcription)** | `$0.36/hr` (`$0.006/min`) | **$0.18** | **$0.36** |
| **Google Cloud STT V2 (Chirp 2/3, `si-LK`)** | `$0.016/min` (`$0.96/hr`, billed in 1s increments) | **$0.48** | **$0.96** |
| **Google Gemini Audio (`gemini-3.5-transcribe`, paid)** | ~`$0.005/min` blended (`$2/MTok` audio in, `$12/MTok` text out) | **~$0.15** | **~$0.30** |
| **OpenAI (`gpt-4o-mini-transcribe` / `gpt-transcribe`)** | `$0.003–$0.0045/min` (`$0.18–$0.27/hr`) | **$0.09 – $0.14** | **$0.18 – $0.27** |

#### B. LLM Cost per Hour of Conversation (80 Translate+Suggest + 25 Custom Replies)

Total tokens per hour of conversation ≈ **118,500 input tokens** and **22,500 output tokens**.

| Model | Input / Output Rate | Cost with Combined Endpoint | Cost if Separate Calls (Original Proposal) |
|---|---|---|---|
| **Claude Sonnet 5.5** (`claude-sonnet-5-5`) | `$2.00 / MTok` in, `$10.00 / MTok` out | **~$0.46 / hr** | ~$0.75 / hr |
| **Claude Haiku 5.5** (`claude-haiku-5-5`) *(optional budget test)* | `$0.10 / MTok` in, `$0.50 / MTok` out | **~$0.02 / hr** | ~$0.04 / hr |

#### C. Hosting (Vercel Hobby / Netlify Starter)

- **$0.00 / month** within free-tier bandwidth and function execution limits for personal and small beta usage.

### Total Estimated Cost per Hour of Conversation

| Stack Combination | Est. Cost / 1 hr Real Chat | Notes |
|---|---|---|
| **Groq or Gemini Free STT + Gemini AI Studio Free LLM *(if approved)*** | **$0.00 / hr** | `$0` v1 stack within free rate limits (free-tier training caveat applies) |
| **Groq, Gemini, or Azure Free STT + Claude Sonnet 5.5** | **~$0.46 / hr** | Great accuracy & privacy on LLM while keeping STT free |
| **OpenAI or Gemini Paid STT + Claude Sonnet 5.5** | **~$0.55 – $0.61 / hr** | Strong balance if paid STT is needed later |
| **Google Cloud STT V2 or Paid Azure + Claude Sonnet 5.5** | **~$0.94 – $0.96 / hr** | Still under $1/hour of active conversation |
| **OpenAI or Gemini Paid STT + Claude Haiku 5.5** | **~$0.11 – $0.17 / hr** | Ultra-low cost if Haiku quality proves sufficient |

**Cost Control Recommendation:** Set a hard **$10–$20/month billing cap** (or budget alert + hard limit) on Anthropic, OpenAI, Google Cloud, and Azure before sharing a beta link.

---

## 6. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| **Sinhala & Singlish STT accuracy is poor** | High | High | Measure 4 engines on 20 real clips in Phase 1 before building the app; show Sinhala transcript side-by-side with **"Edit & Re-translate"**; surface `isUncertain` warnings; keep a **Red-gate fallback** to test direct multimodal audio-to-translation if traditional STT fails. |
| **Spoken vs. formal written Sinhala mismatch (diglossia)** | High | Medium | Many translation systems output stiff literary Sinhala that sounds unnatural in street/home conversation. Include explicit spoken Colombo Sinhala instructions + few-shot examples in prompts, and verify naturalness with a native speaker in Phase 5 & Phase 7. |
| **iOS Safari vs. Android Chrome recording incompatibilities** | Medium | High | Detect supported `MediaRecorder` MIME types dynamically (`webm/opus` vs `mp4`); test both mobile formats in Phase 1 so we confirm our chosen STT engine accepts both natively without heavy server-side `ffmpeg` conversion. |
| **Slow round-trip latency on mobile data** | Medium | Medium | Combine translate + suggest into 1 LLM call; pre-generate Sinhala inside reply chips; record mono compressed audio (~16–32 kbps); show progressive status (`Transcribing...` → `Translating...`) instead of a blank spinner. |
| **Public backend URL abused / unexpected API bill** | Medium | High | Protect all `/api/*` routes with `APP_ACCESS_CODE`, per-IP rate limiting, and `<= 4 MB` payload cap; configure monthly hard spending limits on all API accounts. |
| **Privacy & social awkwardness in live conversations** | Medium | High | Show a consent reminder before first recording; record strictly while holding the button (never background listening); discard audio immediately after transcription unless user explicitly opts in; provide one-tap **"Clear all data"**. |
| **Mistranslation of critical details (numbers, dates, "not")** | Medium | High | Prompt instructs LLM to preserve numbers/names verbatim, never invent missing words, and flag garbled transcripts; wrap transcripts in XML tags (`<transcript>...</transcript>`) to prevent prompt injection; show `"May contain errors"` disclaimer. |
| **Free-tier API data privacy** | Medium | Medium | Free-tier providers (such as Google AI Studio's free tier) may use submitted audio or prompts to improve their models. Warn testers not to record sensitive personal info (passwords, bank details, private addresses) on free tiers, and switch to paid API billing before handling private conversations. |
