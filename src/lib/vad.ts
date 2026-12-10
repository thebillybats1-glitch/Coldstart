import type { VadSensitivity } from "../../shared/types";

export const TARGET_VAD_SAMPLE_RATE = 16_000;

export type SegmentEmitReason = "silence" | "max_length" | "manual_flush";

export interface VadConfig {
  sampleRate: number;
  /** Minimum RMS energy required to start speech regardless of low noise floor */
  minSpeechRms: number;
  /** Multiplier above adaptive noise floor to trigger speech onset */
  startMultiplier: number;
  /** Multiplier above adaptive noise floor to keep speech active (hysteresis) */
  keepMultiplier: number;
  /** Initial ambient noise floor estimate (RMS 0..1) */
  initialNoiseFloor: number;
  /** Maximum ambient noise floor cap so steady loud noise doesn't blind VAD forever */
  maxNoiseFloor: number;
  /** Pre-speech ring buffer duration prepended to each utterance (prevents clipped first syllable) */
  preSpeechMs: number;
  /** Continuous speech energy required before confirming utterance start (rejects clicks/taps) */
  speechConfirmMs: number;
  /** Minimum total speech duration required to emit a segment */
  minSpeechMs: number;
  /** Trailing silence duration before finalizing an utterance */
  silenceMs: number;
  /** Maximum single segment duration before forcing a clean split */
  maxSegmentMs: number;
  /** Tail overlap carried into the next segment on a max_length split */
  overlapMs: number;
}

export interface VadPresetSpec {
  id: VadSensitivity;
  label: string;
  shortLabel: string;
  description: string;
  overrides: Partial<Omit<VadConfig, "sampleRate">>;
}

export const VAD_SENSITIVITY_PRESETS: Record<VadSensitivity, VadPresetSpec> = {
  quiet: {
    id: "quiet",
    label: "Quiet Room",
    shortLabel: "Quiet",
    description: "Picks up soft voices in quiet indoor spaces.",
    overrides: {
      minSpeechRms: 0.011,
      startMultiplier: 2.2,
      keepMultiplier: 1.5,
      initialNoiseFloor: 0.004,
      silenceMs: 900
    }
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    shortLabel: "Normal",
    description: "Everyday cafés, shops, and normal conversation.",
    overrides: {
      minSpeechRms: 0.018,
      startMultiplier: 2.6,
      keepMultiplier: 1.7,
      initialNoiseFloor: 0.007,
      silenceMs: 950
    }
  },
  noisy: {
    id: "noisy",
    label: "Noisy Street / Tuk-tuk",
    shortLabel: "Noisy",
    description: "Stronger noise gate for traffic, engines, and busy streets.",
    overrides: {
      minSpeechRms: 0.032,
      startMultiplier: 3.1,
      keepMultiplier: 2.0,
      initialNoiseFloor: 0.012,
      silenceMs: 850
    }
  }
};

export function createVadConfig(
  sampleRate: number,
  sensitivity: VadSensitivity = "balanced",
  overrides?: Partial<Omit<VadConfig, "sampleRate">>
): VadConfig {
  const preset = VAD_SENSITIVITY_PRESETS[sensitivity] ?? VAD_SENSITIVITY_PRESETS.balanced;
  return {
    sampleRate,
    minSpeechRms: 0.018,
    startMultiplier: 2.6,
    keepMultiplier: 1.7,
    initialNoiseFloor: 0.007,
    maxNoiseFloor: 0.09,
    preSpeechMs: 400,
    speechConfirmMs: 140,
    minSpeechMs: 450,
    silenceMs: 950,
    maxSegmentMs: 12_000,
    overlapMs: 350,
    ...preset.overrides,
    ...(overrides ?? {})
  };
}

export interface VadSegment {
  samples: Float32Array;
  sampleRate: number;
  durationMs: number;
  speechMs: number;
  reason: SegmentEmitReason;
}

export interface VadFrameResult {
  /** Normalized visual audio level (0..1) */
  level: number;
  /** Raw RMS energy of the analysis frame */
  rms: number;
  /** Current adaptive ambient noise floor */
  noiseFloor: number;
  /** True while VAD is actively capturing an utterance */
  isSpeaking: boolean;
  /** Accumulated speech duration of the current active utterance (ms) */
  activeSpeechMs: number;
  /** Populated whenever an utterance finishes or splits */
  segment?: VadSegment;
}

export function computeRms(frame: Float32Array): number {
  if (frame.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < frame.length; i++) {
    const s = frame[i]!;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / frame.length);
}

/**
 * Downsamples mono Float32 PCM to a target sample rate (default 16 kHz) using
 * averaging decimation for clean aliasing suppression without external libraries.
 */
export function downsamplePcm(
  samples: Float32Array,
  fromRate: number,
  toRate = TARGET_VAD_SAMPLE_RATE
): Float32Array {
  if (samples.length === 0 || fromRate <= 0 || toRate <= 0) {
    return new Float32Array(0);
  }
  if (fromRate === toRate) {
    return samples;
  }
  if (toRate > fromRate) {
    // Linear upsample fallback if a mic runs below 16 kHz
    const outLen = Math.max(1, Math.round((samples.length * toRate) / fromRate));
    const out = new Float32Array(outLen);
    const ratio = fromRate / toRate;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = samples[Math.min(idx, samples.length - 1)]!;
      const b = samples[Math.min(idx + 1, samples.length - 1)]!;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);

  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outLen) {
    const nextOffsetBuffer = Math.min(
      samples.length,
      Math.round((offsetResult + 1) * ratio)
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += samples[i]!;
      count++;
    }
    out[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }

  return out;
}

/**
 * Encodes mono Float32 PCM samples (automatically downsampled to 16 kHz) as a
 * standard 16-bit PCM RIFF/WAVE ArrayBuffer (`audio/wav`).
 */
export function encodeWav16kMono(
  samples: Float32Array,
  inputSampleRate = TARGET_VAD_SAMPLE_RATE
): ArrayBuffer {
  const pcm16k = downsamplePcm(samples, inputSampleRate, TARGET_VAD_SAMPLE_RATE);
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = TARGET_VAD_SAMPLE_RATE * blockAlign;
  const dataSize = pcm16k.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM linear format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, TARGET_VAD_SAMPLE_RATE, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < pcm16k.length; i++) {
    const clamped = Math.max(-1, Math.min(1, pcm16k[i]!));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return buffer;
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function concatFloat32(chunks: readonly Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) {
    total += c.length;
  }
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function takeTailSamples(samples: Float32Array, maxSamples: number): Float32Array {
  if (maxSamples <= 0 || samples.length === 0) return new Float32Array(0);
  if (samples.length <= maxSamples) return samples.slice();
  return samples.slice(samples.length - maxSamples);
}

/**
 * Pure, deterministic frame-by-frame Voice Activity Detection (VAD) segmenter.
 *
 * Features:
 * - Adaptive ambient noise floor (handles quiet rooms through Sri Lankan tuk-tuks)
 * - Hysteresis onset/keep thresholds + onset confirmation to reject brief taps/clicks
 * - Pre-speech ring buffer so the first syllable is never clipped
 * - Trailing silence hangover to avoid mid-sentence cuts
 * - Clean max-duration splitting with tail overlap so continuous or overlapping
 *   speakers never lose words on chunk boundaries
 */
export class VadSegmenter {
  private config: VadConfig;
  private noiseFloor: number;

  private preBuffer: Float32Array[] = [];
  private preBufferSamples = 0;

  private pendingFrames: Float32Array[] = [];
  private pendingSpeechMs = 0;

  private isSpeaking = false;
  private activeFrames: Float32Array[] = [];
  private activeTotalSamples = 0;
  private activeSpeechMs = 0;
  private trailingSilenceMs = 0;

  constructor(config: VadConfig) {
    this.config = { ...config };
    this.noiseFloor = config.initialNoiseFloor;
  }

  updateSensitivity(sensitivity: VadSensitivity): void {
    this.config = createVadConfig(this.config.sampleRate, sensitivity);
  }

  getConfig(): Readonly<VadConfig> {
    return this.config;
  }

  getNoiseFloor(): number {
    return this.noiseFloor;
  }

  reset(): void {
    this.preBuffer = [];
    this.preBufferSamples = 0;
    this.pendingFrames = [];
    this.pendingSpeechMs = 0;
    this.isSpeaking = false;
    this.activeFrames = [];
    this.activeTotalSamples = 0;
    this.activeSpeechMs = 0;
    this.trailingSilenceMs = 0;
  }

  /**
   * Feeds a PCM audio frame into the VAD.
   * Optionally pass a separate `analysisFrame` (e.g. speech-bandpass filtered)
   * for energy detection while storing `captureFrame` for higher-fidelity STT.
   */
  pushFrame(
    captureFrame: Float32Array,
    analysisFrame: Float32Array = captureFrame
  ): VadFrameResult {
    const frameCopy = captureFrame.slice();
    const frameMs = (frameCopy.length / this.config.sampleRate) * 1000;
    const rms = computeRms(analysisFrame);

    const startThreshold = Math.max(
      this.config.minSpeechRms,
      this.noiseFloor * this.config.startMultiplier
    );
    const keepThreshold = Math.max(
      this.config.minSpeechRms * 0.65,
      this.noiseFloor * this.config.keepMultiplier
    );

    // Visual meter level normalized against a comfortable conversational range
    const level = Math.max(0, Math.min(1, rms / Math.max(0.08, startThreshold * 2.5)));

    let emittedSegment: VadSegment | undefined;

    if (!this.isSpeaking) {
      if (rms >= startThreshold) {
        this.pendingFrames.push(frameCopy);
        this.pendingSpeechMs += frameMs;

        if (this.pendingSpeechMs >= this.config.speechConfirmMs) {
          // Speech onset confirmed: prepend pre-speech ring buffer + pending onset frames
          this.isSpeaking = true;
          this.activeFrames = [...this.preBuffer, ...this.pendingFrames];
          this.activeTotalSamples =
            this.preBufferSamples +
            this.pendingFrames.reduce((sum, f) => sum + f.length, 0);
          this.activeSpeechMs = this.pendingSpeechMs;
          this.trailingSilenceMs = 0;

          this.preBuffer = [];
          this.preBufferSamples = 0;
          this.pendingFrames = [];
          this.pendingSpeechMs = 0;
        }
      } else {
        // Did not reach onset confirmation; fold any brief blip back into pre-buffer
        if (this.pendingFrames.length > 0) {
          for (const pf of this.pendingFrames) {
            this.appendToPreBuffer(pf);
          }
          this.pendingFrames = [];
          this.pendingSpeechMs = 0;
        }
        this.appendToPreBuffer(frameCopy);

        // Adapt ambient noise floor smoothly during silence
        const alpha = rms < this.noiseFloor ? 0.08 : 0.025;
        this.noiseFloor = Math.min(
          this.config.maxNoiseFloor,
          Math.max(0.002, this.noiseFloor * (1 - alpha) + rms * alpha)
        );
      }
    } else {
      // Currently capturing an utterance
      this.activeFrames.push(frameCopy);
      this.activeTotalSamples += frameCopy.length;

      if (rms >= keepThreshold) {
        this.activeSpeechMs += frameMs;
        this.trailingSilenceMs = 0;
      } else {
        this.trailingSilenceMs += frameMs;
      }

      const activeDurationMs = (this.activeTotalSamples / this.config.sampleRate) * 1000;

      if (this.trailingSilenceMs >= this.config.silenceMs) {
        emittedSegment = this.finalizeActive("silence");
      } else if (activeDurationMs >= this.config.maxSegmentMs) {
        emittedSegment = this.finalizeActive("max_length");
      }
    }

    return {
      level,
      rms,
      noiseFloor: this.noiseFloor,
      isSpeaking: this.isSpeaking,
      activeSpeechMs: Math.round(this.activeSpeechMs),
      ...(emittedSegment ? { segment: emittedSegment } : {})
    };
  }

  /**
   * Flushes any in-progress utterance when the user manually pauses/stops Live Listen.
   */
  flush(): VadSegment | undefined {
    if (!this.isSpeaking) {
      this.reset();
      return undefined;
    }
    return this.finalizeActive("manual_flush");
  }

  private appendToPreBuffer(frame: Float32Array): void {
    const maxPreSamples = Math.round(
      (this.config.preSpeechMs / 1000) * this.config.sampleRate
    );
    if (maxPreSamples <= 0) return;

    this.preBuffer.push(frame);
    this.preBufferSamples += frame.length;

    while (this.preBuffer.length > 1 && this.preBufferSamples - this.preBuffer[0]!.length >= maxPreSamples) {
      const dropped = this.preBuffer.shift()!;
      this.preBufferSamples -= dropped.length;
    }
  }

  private finalizeActive(reason: SegmentEmitReason): VadSegment | undefined {
    const combined = concatFloat32(this.activeFrames);
    const speechMs = Math.round(this.activeSpeechMs);
    const durationMs = Math.round((combined.length / this.config.sampleRate) * 1000);

    // On max_length splits, keep a short tail overlap in the active buffer so
    // continuous speech (or overlapping speakers) does not drop boundary words.
    if (reason === "max_length" && this.config.overlapMs > 0) {
      const overlapSamples = Math.round(
        (this.config.overlapMs / 1000) * this.config.sampleRate
      );
      const tail = takeTailSamples(combined, overlapSamples);
      this.activeFrames = tail.length > 0 ? [tail] : [];
      this.activeTotalSamples = tail.length;
      this.activeSpeechMs = 0;
      this.trailingSilenceMs = 0;
      this.isSpeaking = true;
    } else {
      this.isSpeaking = false;
      this.activeFrames = [];
      this.activeTotalSamples = 0;
      this.activeSpeechMs = 0;
      this.trailingSilenceMs = 0;
    }

    if (speechMs < this.config.minSpeechMs || combined.length === 0) {
      return undefined;
    }

    return {
      samples: combined,
      sampleRate: this.config.sampleRate,
      durationMs,
      speechMs,
      reason
    };
  }
}
