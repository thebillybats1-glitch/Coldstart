export interface TtsVoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

export interface SpeechUtteranceLike {
  lang: string;
  rate: number;
  pitch: number;
  voice: TtsVoiceLike | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SpeechSynthesisLike {
  getVoices(): readonly TtsVoiceLike[];
  speak(utterance: SpeechUtteranceLike): void;
  cancel(): void;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface SinhalaTtsStatus {
  supported: boolean;
  hasSinhalaVoice: boolean;
  voice: TtsVoiceLike | null;
  voiceName?: string;
}

export type SpeakSinhalaResult =
  | { ok: true; voiceName: string }
  | {
      ok: false;
      reason: "unsupported" | "no-sinhala-voice" | "empty";
      message: string;
    };

export const NO_SINHALA_VOICE_MESSAGE =
  "No Sinhala voice on this device — show the Sinhala card or read the Singlish guide above.";

const TTS_ECHO_TAIL_MS = 250;
let activeTtsCount = 0;
let ttsTailUntilMs = 0;

function markTtsStarted(): void {
  activeTtsCount++;
}

function markTtsStopped(): void {
  activeTtsCount = Math.max(0, activeTtsCount - 1);
  ttsTailUntilMs = Date.now() + TTS_ECHO_TAIL_MS;
}

/**
 * Returns true while Sinhala TTS is actively speaking or within the short
 * acoustic echo cooldown tail immediately after playback finishes.
 */
export function isTtsSpeaking(): boolean {
  if (activeTtsCount > 0 || Date.now() < ttsTailUntilMs) {
    return true;
  }
  try {
    return typeof window !== "undefined" && Boolean(window.speechSynthesis?.speaking);
  } catch {
    return false;
  }
}

function getDefaultSynth(): SpeechSynthesisLike | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  return window.speechSynthesis as unknown as SpeechSynthesisLike;
}

function normalizeLang(lang: string): string {
  return lang.trim().toLowerCase().replace(/_/g, "-");
}

/**
 * Selects the best installed Sinhala voice (`si-LK` preferred, then `si` / `si-*`,
 * or a voice explicitly named Sinhala). Never falls back to an English voice.
 */
export function findSinhalaVoice(
  voices: readonly TtsVoiceLike[]
): TtsVoiceLike | null {
  const exactSriLanka = voices.find((v) => normalizeLang(v.lang) === "si-lk");
  if (exactSriLanka) return exactSriLanka;

  const genericSinhala = voices.find((v) => {
    const lang = normalizeLang(v.lang);
    return lang === "si" || lang.startsWith("si-");
  });
  if (genericSinhala) return genericSinhala;

  const namedSinhala = voices.find((v) =>
    v.name.toLowerCase().includes("sinhala")
  );
  return namedSinhala ?? null;
}

export function getSinhalaTtsStatus(
  synth: SpeechSynthesisLike | null = getDefaultSynth()
): SinhalaTtsStatus {
  if (!synth || typeof synth.getVoices !== "function") {
    return {
      supported: false,
      hasSinhalaVoice: false,
      voice: null
    };
  }

  const voices = synth.getVoices();
  const voice = findSinhalaVoice(voices);
  return {
    supported: true,
    hasSinhalaVoice: voice !== null,
    voice,
    voiceName: voice?.name
  };
}

export function stopSpeaking(
  synth: SpeechSynthesisLike | null = getDefaultSynth()
): void {
  activeTtsCount = 0;
  ttsTailUntilMs = Date.now() + TTS_ECHO_TAIL_MS;
  try {
    synth?.cancel();
  } catch {
    // ignore speechSynthesis cancel errors in restricted webviews
  }
}

export function subscribeVoicesChanged(
  listener: () => void,
  synth: SpeechSynthesisLike | null = getDefaultSynth()
): () => void {
  if (!synth?.addEventListener || !synth?.removeEventListener) {
    return () => {};
  }
  synth.addEventListener("voiceschanged", listener);
  return () => {
    synth.removeEventListener?.("voiceschanged", listener);
  };
}

export function speakSinhala(
  text: string,
  opts?: {
    synth?: SpeechSynthesisLike | null;
    createUtterance?: (text: string) => SpeechUtteranceLike;
    onEnd?: () => void;
    onError?: () => void;
  }
): SpeakSinhalaResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: "empty",
      message: "Nothing to read aloud yet."
    };
  }

  const synth = opts?.synth === undefined ? getDefaultSynth() : opts.synth;
  const status = getSinhalaTtsStatus(synth);
  if (!status.supported || !synth) {
    return {
      ok: false,
      reason: "unsupported",
      message: "Read-aloud is not supported in this browser."
    };
  }

  if (!status.voice) {
    return {
      ok: false,
      reason: "no-sinhala-voice",
      message: NO_SINHALA_VOICE_MESSAGE
    };
  }

  const createUtterance =
    opts?.createUtterance ??
    ((value: string) => {
      if (typeof SpeechSynthesisUtterance === "undefined") {
        throw new Error("SpeechSynthesisUtterance is unavailable.");
      }
      return new SpeechSynthesisUtterance(
        value
      ) as unknown as SpeechUtteranceLike;
    });

  let utterance: SpeechUtteranceLike;
  try {
    utterance = createUtterance(trimmed);
  } catch {
    return {
      ok: false,
      reason: "unsupported",
      message: "Read-aloud is not supported in this browser."
    };
  }

  utterance.lang = status.voice.lang || "si-LK";
  utterance.rate = 0.92;
  utterance.pitch = 1.0;
  utterance.voice = status.voice;
  let settled = false;
  const finish = (cb?: () => void) => {
    if (settled) return;
    settled = true;
    markTtsStopped();
    cb?.();
  };
  utterance.onend = () => finish(opts?.onEnd);
  utterance.onerror = () => finish(opts?.onError);

  synth.cancel();
  activeTtsCount = 0;
  markTtsStarted();
  synth.speak(utterance);

  return {
    ok: true,
    voiceName: status.voice.name
  };
}
