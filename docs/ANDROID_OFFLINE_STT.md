# Android True Offline STT (`whisper.cpp` + Model Manifest Guide)

This document explains how to convert `SinhaSpeech/whisper-small-sinhala-run12-best` to quantized GGML format, compile the `whisper.cpp` Android NDK library on your main PC, and sideload or swap models on your phone without rebuilding the APK.

---

## 1. Architecture Overview

| Layer | File | Role |
|---|---|---|
| **Model Manifest Schema** | [`lib/stt/offline-manifest.ts`](../lib/stt/offline-manifest.ts) | Zod-validated `filesDir/models/manifest.json` (shared by STT & Stage 4 translation models) |
| **Capacitor JS Bridge** | [`lib/stt/offline-plugin.ts`](../lib/stt/offline-plugin.ts) | `SinhalineOfflineStt` plugin contract (`getStatus`, `downloadModel`, `importModel`, `loadModel`, `transcribeWav`) |
| **Swappable STT Engine** | [`lib/stt/native-whisper.ts`](../lib/stt/native-whisper.ts) | `NativeWhisperAdapter` implementing `SpeechToText` (`id: "whisper-native"`) + `OfflineSttModelManager` |
| **Android Kotlin Plugin** | [`android/app/src/main/java/lk/sinhaline/app/stt/SinhalineOfflineSttPlugin.kt`](../android/app/src/main/java/lk/sinhaline/app/stt/SinhalineOfflineSttPlugin.kt) | Manages `context.filesDir/models/`, SAF file import, streaming HTTPS downloads + SHA-256, and single-threaded inference |
| **Android JNI + CMake** | [`android/app/src/main/cpp/whisper_jni.cpp`](../android/app/src/main/cpp/whisper_jni.cpp), [`CMakeLists.txt`](../android/app/src/main/cpp/CMakeLists.txt) | Links `whisper.cpp` (`arm64-v8a` NEON/FP16+dotprod & `x86_64`) or builds a safe stub if `whisper.cpp` is not cloned yet |

---

## 2. Convert & Quantize `SinhaSpeech/whisper-small-sinhala-run12-best`

You can run this once on **Google Colab** (recommended — free CPU/T4, zero local Python bloat) or on your main PC with Python 3.10+ and CMake.

### A. Convert HuggingFace Whisper Small → FP16 GGML

```bash
# 1. Clone whisper.cpp & openai/whisper (for mel_filters.npz / tokenizer assets)
git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git
git clone --depth 1 https://github.com/openai/whisper.git

# 2. Download the fine-tuned SinhaSpeech HuggingFace model
pip install -q huggingface_hub torch transformers numpy
python -c "from huggingface_hub import snapshot_download; snapshot_download('SinhaSpeech/whisper-small-sinhala-run12-best', local_dir='sinhaspeech-hf')"

# 3. Convert HuggingFace safetensors/pytorch -> GGML FP16 (~488 MB)
python whisper.cpp/models/convert-h5-to-ggml.py sinhaspeech-hf whisper ./out-ggml
mv ./out-ggml/ggml-model.bin ./ggml-sinhaspeech-small-f16.bin
```

### B. Quantize to `q5_1` (~190 MB, Recommended) or `q8_0` (~265 MB)

```bash
# Build whisper-quantize CLI
cmake -B whisper.cpp/build -S whisper.cpp
cmake --build whisper.cpp/build --target whisper-quantize -j

# Quantize FP16 -> Q5_1 (~190 MB; best speed + Sinhala CER balance on Android ARM64)
./whisper.cpp/build/bin/whisper-quantize \
  ./ggml-sinhaspeech-small-f16.bin \
  ./ggml-sinhaspeech-small-q5_1.bin \
  q5_1

# Optional: compute SHA-256 checksum for manifest.json verification
sha256sum ./ggml-sinhaspeech-small-q5_1.bin
```

> **Quick sanity check on desktop/Colab before copying to phone:**
> ```bash
> cmake --build whisper.cpp/build --target whisper-cli -j
> ./whisper.cpp/build/bin/whisper-cli -m ./ggml-sinhaspeech-small-q5_1.bin -l si -f sample_16k_mono.wav
> ```

---

## 3. Main PC Android Studio / NDK Setup & APK Build

### Prerequisites (Main PC)
1. **Android Studio** (Ladybug / Meerkat+ with bundled **JDK 21**).
2. In **Android Studio → Settings → Android SDK**:
   - **SDK Platform:** Android API **37** (matching `compileSdkVersion = 37` in `android/variables.gradle`)
   - **SDK Tools:** `NDK (Side by side)` (27.x), `CMake` (3.22.1+), `Android SDK Platform-Tools` (`adb`).
3. Set environment variables (Windows PowerShell / System Settings):
   - `ANDROID_HOME` = `C:\Users\<You>\AppData\Local\Android\Sdk`
   - `JAVA_HOME` = `C:\Program Files\Android\Android Studio\jbr`
   - Add `%ANDROID_HOME%\platform-tools` to `PATH`.

### Clone `whisper.cpp` & Build the APK

```powershell
# 1. Clone whisper.cpp into the CMake expected path (gitignored in android/.gitignore)
git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git android/app/src/main/cpp/whisper.cpp

# 2. Build Capacitor web bundle (disables PWA service worker, bundles local Silero /vad/*) and sync
npm run cap:sync

# 3. Compile debug APK from CLI (or open android/ in Android Studio)
cd android
.\gradlew.bat assembleDebug
```

`CMakeLists.txt` automatically detects `android/app/src/main/cpp/whisper.cpp/CMakeLists.txt`, enables `SINHALINE_HAS_WHISPER_CPP=1`, and compiles `libsinhaline_whisper.so` with `-O3 -march=armv8.2-a+fp16+dotprod` for `arm64-v8a` (plus `x86_64` for emulators).

Install the APK onto a USB-connected phone:

```powershell
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 4. Installing or Swapping Models on the Phone (Zero APK Code Changes)

Models are stored in app-private internal storage at:

```text
/data/data/lk.sinhaline.app/files/models/
├── manifest.json
└── ggml-sinhaspeech-small-q5_1.bin
```

### Option A — Sideload from Phone Storage (No `adb` needed after install)
1. Copy `ggml-sinhaspeech-small-q5_1.bin` to your phone's `Downloads` folder (via USB, Nearby Share, or Drive).
2. Open Sinhaline → **Settings → Offline Speech Model (Whisper)** → tap **Import `.bin` / `.gguf`**.
3. Pick the file — the plugin copies it into `filesDir/models/`, computes its SHA-256, updates `manifest.json`, and sets it as the active STT model.

### Option B — One-Time In-App HTTPS Download
1. Host your quantized `.bin` file on HuggingFace (or any HTTPS link).
2. Open Sinhaline → **Settings → Offline Speech Model (Whisper)** → paste the HTTPS URL → tap **Download**.

### Option C — Direct `adb` Sideload (Debug Builds)

```powershell
adb push ggml-sinhaspeech-small-q5_1.bin /data/local/tmp/
adb shell "run-as lk.sinhaline.app mkdir -p files/models && run-as lk.sinhaline.app cp /data/local/tmp/ggml-sinhaspeech-small-q5_1.bin files/models/ggml-sinhaspeech-small-q5_1.bin && rm /data/local/tmp/ggml-sinhaspeech-small-q5_1.bin"
```

### Example `filesDir/models/manifest.json`

```json
{
  "schemaVersion": 1,
  "activeSttModelId": "sinhaspeech-whisper-small-q5_1",
  "models": [
    {
      "id": "sinhaspeech-whisper-small-q5_1",
      "kind": "stt",
      "runtime": "whisper-ggml",
      "name": "SinhaSpeech Whisper Small (Sinhala, Q5_1)",
      "filename": "ggml-sinhaspeech-small-q5_1.bin",
      "version": "run12-best-q5_1",
      "quantization": "q5_1",
      "language": "si",
      "sourceRepo": "SinhaSpeech/whisper-small-sinhala-run12-best"
    }
  ]
}
```

To upgrade to a newly fine-tuned model (e.g., `run15-best-q5_1` or `q8_0`), simply import or download the new `.bin`/`.gguf` file via Settings — no APK recompilation or code edits required.
