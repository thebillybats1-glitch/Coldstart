# Phase 4: Installable Android PWA & Mobile UX Polish

> **Status:** Complete & deployed on `https://sinhaline.vercel.app`.

## Step 0 Production STT & Warmup Verification

Verified against the live production deployment (`https://sinhaline.vercel.app`, protected by `APP_ACCESS_CODE` via `X-App-Code` header):

| Check | Endpoint / Input | Result | Latency |
|---|---|---|---|
| Modal cold warmup | `POST /api/warmup` (1st call) | `ok: true`, `warmed: false`, `reason: "unreachable"` (25s timeout while container cold-started) | `25,004 ms` |
| Modal warm check | `POST /api/warmup` (2nd call) | `ok: true`, `warmed: true` | `265 ms` |
| WAV transcription | `POST /api/transcribe` (`bench/clips/hf_02_slow_clear.wav`) | `engine: "sinhaspeech-http"`, no `fallbackFrom` (`උපසිරැසි බාගෙන විතරක් යන අයට`) | `3,820 ms` |
| WebM transcription | `POST /api/transcribe` (`bench/clips/hf_05_fast_casual.webm`) | `engine: "sinhaspeech-http"`, no `fallbackFrom` (`මට ඔවුන්ට පුළුවන් දෙයක් කරන්නැයි`) | `2,179 ms` |

## 1. Installable Android PWA (`vite-plugin-pwa`)

- **Web App Manifest (`dist/manifest.webmanifest`):**
  - `name`: `"Sinhaline — Sinhala Live Translator"`, `short_name`: `"Sinhaline"`
  - `start_url`: `"/"`, `scope`: `"/"`, `display`: `"standalone"`, `orientation`: `"portrait"`
  - `theme_color`: `"#0f766e"`, `background_color`: `"#fafaf9"`
- **App Icons ([scripts/generate-icons.mjs](../scripts/generate-icons.mjs)):**
  - `public/favicon.svg` — vector emblem
  - `public/pwa-192x192.png` (`192×192`, `purpose: "any"`)
  - `public/pwa-512x512.png` (`512×512`, `purpose: "any"`)
  - `public/pwa-maskable-512x512.png` (`512×512`, `purpose: "maskable"`, full-bleed `#0f766e` background with emblem inside the inner 68% safe zone)
  - `public/apple-touch-icon.png` (`180×180`)
- **Offline App Shell & API Safety ([vite.config.ts](../vite.config.ts), [vercel.json](../vercel.json)):**
  - Workbox precaches the app shell (`index.html`, JS/CSS, SVG/PNG icons, manifest) with `skipWaiting: true`, `clientsClaim: true`, and `cleanupOutdatedCaches: true`.
  - `/api/*` is explicitly configured as **`NetworkOnly`** and excluded from `navigateFallback` (`navigateFallbackDenylist: [/^\/api\//]`) so API responses are never cached.
  - [vercel.json](../vercel.json) excludes `sw.js`, `registerSW.js`, `manifest.webmanifest`, `workbox-*`, `pwa-*`, `favicon.svg`, and `apple-touch-icon.png` from the SPA `/index.html` rewrite and serves `manifest.webmanifest` with `application/manifest+json; charset=utf-8`.
- **Android Chrome Install:** Open `https://sinhaline.vercel.app` in Android Chrome → tap **Install app** (or Settings → **Install Sinhaline App** when prompted by `beforeinstallprompt`).

## 2. Branding & Mobile UX Polish (`360px+`)

- **Branded Launch Splash ([index.html](../index.html), [SinhalineLogo.tsx](../src/components/SinhalineLogo.tsx)):** Inline SVG + title splash rendered inside `#root` until React mounts, paired with `viewport-fit=cover` and top/bottom `env(safe-area-inset-*)` padding across all screens and the full-screen Show Card.
- **Bigger Hold-to-Record + Haptics ([ConversationScreen.tsx](../src/components/ConversationScreen.tsx), [haptics.ts](../src/lib/haptics.ts)):** Increased button height to `80px` (`h-20`), added `0:00 / 1:00` timer display, and wired `navigator.vibrate` pulses for record start, release, and errors.
- **Status, Offline & Fallback Clarity ([App.tsx](../src/App.tsx), [TurnDetailSheet.tsx](../src/components/TurnDetailSheet.tsx)):**
  - Offline banner warns when disconnected while keeping saved conversations and starter Sinhala cards accessible.
  - `401` access-code errors show a one-tap link directly to **Settings**.
  - Incoming turns transcribed via the `gemini-flash-audio` fallback display a **`Gemini fallback`** pill on the chat bubble and full fallback reason inside Turn Details.

## 3. Conversation Presets ([presets.ts](../src/lib/presets.ts))

Five real-life Sri Lanka presets are available both on the empty Conversation screen and in History:

1. **Tuk-tuk** — destination, meter fare, negotiation, drop-off
2. **Café / Restaurant** — spice level, water, ordering, bill
3. **Landlord / Boarding** — monthly rent, electricity/water bills, repairs
4. **Shop / Market** — prices, discounts, card/cash payment
5. **Directions** — main road, distance, Fort bus route

Selecting a preset sets `conversation.note` for the LLM and seeds 3 instant Sinhala + Singlish starter reply chips (0 extra API calls).

## 4. Optional Sinhala Read-Aloud ([tts.ts](../src/lib/tts.ts))

- Uses browser `window.speechSynthesis` and selects an installed `si-LK` (or `si` / `Sinhala`) voice without ever falling back to an English voice (which would mispronounce Sinhala script).
- Available on the **Reply Composer** (normal and full-screen Show Card), on your saved **"me"** turns in **Turn Details**, and summarized in **Settings**.
- If no Sinhala voice is installed on the device, the UI shows `"No Sinhala voice on this device — show the Sinhala card or read the Singlish guide above."`

### Proposed Server TTS Options (Not Added Yet — Cost Estimate)

Browser `speechSynthesis` coverage for `si-LK` varies by Android OEM/Google Speech Services pack. If reliable audio playback on every phone is needed later, here are the two clean server-side options (kept unimplemented pending approval):

| Provider | Sinhala Voice | Published Pricing | Est. Cost for 100 Replies (~50 chars each) | Notes |
|---|---|---|---|---|
| **Google Cloud Text-to-Speech** | `si-LK-Standard-A` *(Standard)* | Free tier: **4M chars/mo**; Paid: `$4.00 / 1M chars` | **$0.00** (free tier) / **~$0.02** paid | Requires GCP billing account even for free tier; returns compact MP3 |
| **Azure AI Speech TTS** | `si-LK-ThiliniNeural` / `si-LK-SameeraNeural` | Free F0 tier: **0.5M neural chars/mo**; Paid: `$15.00 / 1M chars` | **$0.00** (F0 free) / **~$0.075** paid | Neural voice quality; can reuse Azure Students subscription if available |

## 5. Android Phone-Clip Benchmark Checklist (Step 2)

To compare `sinhaspeech-http` vs `gemini-flash-audio` on real Android recordings:

1. Record **12–16 short clips (5–15 s each)** using your Android phone (built-in Voice Recorder `.m4a`/`.wav`/`.ogg`, or Chrome `.webm`) across:
   - `singlish_mixed` (4 clips): everyday Sinhala + English words (*bus, bill, Wi-Fi, rent, meter, university*).
   - `noisy` (4 clips): running tuk-tuk/street traffic or café chatter.
   - `short_numbers_names` (4 clips): prices (`1,500`, `350`), times (`7:30`), phone numbers, and yes/no replies.
   - `fast_casual` / addresses (4 clips): street names, Colombo landmarks, hostel/boarding directions.
2. Copy the audio files into `bench/clips/phone/` and create `bench/phone_ground_truth.json` (using [ground_truth.example.json](../bench/ground_truth.example.json) as the template).
3. Validate and run the head-to-head comparison:

   ```powershell
   $env:PATH = "C:\Program Files\nodejs;$env:PATH"
   npm.cmd run bench -- --dry-run --ground-truth bench/phone_ground_truth.json
   npm.cmd run bench -- --ground-truth bench/phone_ground_truth.json --only sinhaspeech-http,gemini-flash-audio
   ```
