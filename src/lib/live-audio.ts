import type { VadSensitivity } from "../../shared/types";
import {
  createVadConfig,
  encodeWav16kMono,
  type SegmentEmitReason,
  VadSegmenter
} from "./vad";

export interface LiveAudioSegment {
  blob: Blob;
  mimeType: "audio/wav";
  durationMs: number;
  speechMs: number;
  reason: SegmentEmitReason;
}

export interface LiveAudioTelemetry {
  level: number;
  isSpeaking: boolean;
  noiseFloor: number;
  activeSpeechMs: number;
  mutedByTts: boolean;
}

export interface LiveVadSession {
  setSensitivity: (sensitivity: VadSensitivity) => void;
  setPaused: (paused: boolean) => void;
  flushCurrent: () => void;
  stop: (options?: { flush?: boolean }) => Promise<void>;
}

export interface StartLiveVadOptions {
  sensitivity: VadSensitivity;
  onSegment: (segment: LiveAudioSegment) => void;
  onTelemetry?: (telemetry: LiveAudioTelemetry) => void;
  onError?: (message: string) => void;
  /** Optional hook to suppress VAD capture (e.g., while TTS read-aloud is active) */
  shouldSuppressCapture?: () => boolean;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

const PCM_WORKLET_NAME = "sinhaline-vad-capture";

const PCM_WORKLET_SOURCE = `
class SinhalineVadCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._bufferSize = 2048;
    this._buf = new Float32Array(this._bufferSize);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];
    let readOffset = 0;
    while (readOffset < channel.length) {
      const remaining = this._bufferSize - this._offset;
      const toCopy = Math.min(remaining, channel.length - readOffset);
      this._buf.set(channel.subarray(readOffset, readOffset + toCopy), this._offset);
      this._offset += toCopy;
      readOffset += toCopy;
      if (this._offset >= this._bufferSize) {
        const out = this._buf;
        this.port.postMessage(out, [out.buffer]);
        this._buf = new Float32Array(this._bufferSize);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("${PCM_WORKLET_NAME}", SinhalineVadCaptureProcessor);
`;

function defaultShouldSuppressTts(): boolean {
  try {
    return typeof window !== "undefined" && Boolean(window.speechSynthesis?.speaking);
  } catch {
    return false;
  }
}

async function acquireScreenWakeLock(): Promise<WakeLockSentinelLike | null> {
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock?.request) return null;
    return await nav.wakeLock.request("screen");
  } catch {
    return null;
  }
}

/**
 * Starts a continuous hands-free microphone session backed by Web Audio API
 * (highpass rumble filter + AudioWorklet/ScriptProcessor + adaptive VadSegmenter).
 *
 * Emits self-contained 16 kHz mono 16-bit WAV blobs (`audio/wav`) with pre-speech
 * padding so every chunk is directly valid for `/api/transcribe` (SinhaSpeech & Gemini)
 * without container-header truncation bugs.
 */
export async function startLiveVadSession(
  options: StartLiveVadOptions
): Promise<LiveVadSession> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    throw new Error(
      "Live Listen requires microphone access. Try Android Chrome or HTTPS."
    );
  }

  const AudioCtx =
    typeof window !== "undefined"
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    throw new Error("Web Audio API is not supported in this browser.");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      throw new Error(
        "Microphone permission was denied. Allow mic access in your browser settings and try again."
      );
    }
    if (name === "NotFoundError") {
      throw new Error("No microphone was found on this device.");
    }
    throw new Error(
      err instanceof Error ? err.message : "Could not access microphone for Live Listen."
    );
  }

  const audioCtx = new AudioCtx();
  if (audioCtx.state === "suspended") {
    try {
      await audioCtx.resume();
    } catch {
      // Ignore if resume fails; audio graph will activate when ready
    }
  }

  const source = audioCtx.createMediaStreamSource(stream);

  // High-pass filter at 105 Hz strips DC offset, wind, and tuk-tuk engine rumble
  // while keeping spoken Sinhala/English fundamentals clear.
  const highpass = audioCtx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 105;
  highpass.Q.value = 0.7;

  // Silent gain node keeps the graph pulled in Chromium without playing mic audio to speakers
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;

  const segmenter = new VadSegmenter(
    createVadConfig(audioCtx.sampleRate, options.sensitivity)
  );
  const shouldSuppress = options.shouldSuppressCapture ?? defaultShouldSuppressTts;

  let paused = false;
  let stopped = false;
  let lastTelemetryAt = 0;
  let workletNode: AudioWorkletNode | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  let workletBlobUrl: string | null = null;

  const wakeLock = await acquireScreenWakeLock();

  const emitEncodedSegment = (
    samples: Float32Array,
    sampleRate: number,
    durationMs: number,
    speechMs: number,
    reason: SegmentEmitReason
  ) => {
    const wavBuffer = encodeWav16kMono(samples, sampleRate);
    const blob = new Blob([wavBuffer], { type: "audio/wav" });
    options.onSegment({
      blob,
      mimeType: "audio/wav",
      durationMs,
      speechMs,
      reason
    });
  };

  const handlePcmFrame = (frame: Float32Array) => {
    if (stopped) return;

    const suppressedByTts = shouldSuppress();
    if (paused || suppressedByTts) {
      // If TTS starts talking mid-capture, discard pending noise so we don't transcribe ourselves
      if (suppressedByTts) {
        segmenter.reset();
      }
      const now = Date.now();
      if (options.onTelemetry && now - lastTelemetryAt >= 80) {
        lastTelemetryAt = now;
        options.onTelemetry({
          level: 0,
          isSpeaking: false,
          noiseFloor: segmenter.getNoiseFloor(),
          activeSpeechMs: 0,
          mutedByTts: suppressedByTts
        });
      }
      return;
    }

    const res = segmenter.pushFrame(frame);

    const now = Date.now();
    if (options.onTelemetry && (now - lastTelemetryAt >= 65 || Boolean(res.segment))) {
      lastTelemetryAt = now;
      options.onTelemetry({
        level: res.level,
        isSpeaking: res.isSpeaking,
        noiseFloor: res.noiseFloor,
        activeSpeechMs: res.activeSpeechMs,
        mutedByTts: false
      });
    }

    if (res.segment) {
      emitEncodedSegment(
        res.segment.samples,
        res.segment.sampleRate,
        res.segment.durationMs,
        res.segment.speechMs,
        res.segment.reason
      );
    }
  };

  source.connect(highpass);

  // Prefer AudioWorkletNode (off-main-thread PCM framing) with ScriptProcessorNode fallback
  let workletReady = false;
  if (
    typeof AudioWorkletNode !== "undefined" &&
    audioCtx.audioWorklet &&
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  ) {
    try {
      const workletBlob = new Blob([PCM_WORKLET_SOURCE], {
        type: "application/javascript"
      });
      workletBlobUrl = URL.createObjectURL(workletBlob);
      await audioCtx.audioWorklet.addModule(workletBlobUrl);
      workletNode = new AudioWorkletNode(audioCtx, PCM_WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1
      });
      workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (ev.data instanceof Float32Array) {
          handlePcmFrame(ev.data);
        }
      };
      highpass.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);
      workletReady = true;
    } catch {
      if (workletBlobUrl) {
        URL.revokeObjectURL(workletBlobUrl);
        workletBlobUrl = null;
      }
      workletNode = null;
    }
  }

  if (!workletReady) {
    if (typeof audioCtx.createScriptProcessor !== "function") {
      for (const track of stream.getTracks()) track.stop();
      await audioCtx.close().catch(() => {});
      throw new Error("This browser does not support live audio processing.");
    }
    scriptNode = audioCtx.createScriptProcessor(4096, 1, 1);
    scriptNode.onaudioprocess = (ev) => {
      const channel = ev.inputBuffer.getChannelData(0);
      handlePcmFrame(channel);
    };
    highpass.connect(scriptNode);
    scriptNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);
  }

  // Handle unexpected hardware mic disconnect (e.g., Bluetooth headset disconnect or OS revoke)
  for (const track of stream.getTracks()) {
    track.onended = () => {
      if (!stopped) {
        options.onError?.("Microphone stream stopped unexpectedly.");
      }
    };
  }

  const flushCurrent = () => {
    const flushed = segmenter.flush();
    if (flushed) {
      emitEncodedSegment(
        flushed.samples,
        flushed.sampleRate,
        flushed.durationMs,
        flushed.speechMs,
        flushed.reason
      );
    }
  };

  return {
    setSensitivity: (sensitivity: VadSensitivity) => {
      segmenter.updateSensitivity(sensitivity);
    },
    setPaused: (nextPaused: boolean) => {
      if (nextPaused && !paused) {
        flushCurrent();
      }
      paused = nextPaused;
      if (!nextPaused) {
        segmenter.reset();
      }
    },
    flushCurrent,
    stop: async (stopOpts) => {
      if (stopped) return;
      if (stopOpts?.flush && !paused) {
        flushCurrent();
      }
      stopped = true;
      segmenter.reset();

      try {
        workletNode?.port.close();
        workletNode?.disconnect();
      } catch {
        // ignore
      }
      try {
        if (scriptNode) {
          scriptNode.onaudioprocess = null;
          scriptNode.disconnect();
        }
      } catch {
        // ignore
      }
      try {
        highpass.disconnect();
        source.disconnect();
        silentGain.disconnect();
      } catch {
        // ignore
      }
      if (workletBlobUrl) {
        URL.revokeObjectURL(workletBlobUrl);
        workletBlobUrl = null;
      }
      for (const track of stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      await wakeLock?.release().catch(() => {});
      await audioCtx.close().catch(() => {});
    }
  };
}
