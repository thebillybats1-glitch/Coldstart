export type LanguageHint = "si" | "si-en" | "si-en-live";

export type EngineId =
  | "groq-whisper-v3"
  | "groq-whisper-turbo"
  | "gemini-flash-audio"
  | "sinhaspeech-http"
  | "azure-speech"
  | "whisper-native";

export interface TranscribeOptions {
  languageHint?: LanguageHint;
  filename?: string;
  signal?: AbortSignal;
}

export interface TranscribeResult {
  text: string;
  confidence?: number;
  latencyMs: number;
  durationSec?: number;
  inputTokens?: number;
  outputTokens?: number;
}

/** Backend speech engine adapter (uses Uint8Array instead of browser Blob). */
export interface SpeechToText {
  readonly id: EngineId;
  readonly name: string;
  transcribe(
    audio: Uint8Array,
    mimeType: string,
    opts?: TranscribeOptions
  ): Promise<TranscribeResult>;
}

export type SttErrorCode =
  | "AUTH_ERROR"
  | "RATE_LIMIT"
  | "UNSUPPORTED_FORMAT"
  | "BAD_REQUEST"
  | "SERVER_ERROR"
  | "EMPTY_RESPONSE"
  | "NETWORK_ERROR";

export class SttError extends Error {
  readonly code: SttErrorCode;
  readonly engineId: EngineId;
  readonly status?: number;

  constructor(
    message: string,
    opts: {
      code: SttErrorCode;
      engineId: EngineId;
      status?: number;
      cause?: unknown;
    }
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "SttError";
    this.code = opts.code;
    this.engineId = opts.engineId;
    this.status = opts.status;
  }
}

export type FetchLike = typeof fetch;

export function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
