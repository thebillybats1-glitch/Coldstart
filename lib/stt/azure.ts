import { extensionForMime, stripMimeParams } from "./mime.js";
import {
  type FetchLike,
  type SpeechToText,
  SttError,
  type TranscribeOptions,
  type TranscribeResult
} from "./types.js";

export type AzureSpeechMode = "auto" | "short-audio" | "fast";

export interface AzureAdapterConfig {
  apiKey: string;
  region: string;
  mode?: AzureSpeechMode;
  name?: string;
  fetchFn?: FetchLike;
}

interface AzureShortAudioResponse {
  RecognitionStatus?: string;
  DisplayText?: string;
  Duration?: number;
  NBest?: Array<{
    Confidence?: number;
    Display?: string;
    Lexical?: string;
  }>;
}

interface AzureFastPhrase {
  text?: string;
  confidence?: number;
}

interface AzureFastResponse {
  durationMilliseconds?: number;
  combinedPhrases?: Array<{
    text?: string;
  }>;
  phrases?: AzureFastPhrase[];
}

export class AzureSpeechAdapter implements SpeechToText {
  readonly id = "azure-speech" as const;
  readonly name: string;
  private readonly apiKey: string;
  private readonly region: string;
  private readonly mode: AzureSpeechMode;
  private readonly fetchFn: FetchLike;

  constructor(config: AzureAdapterConfig) {
    this.apiKey = config.apiKey;
    this.region = config.region.trim();
    this.mode = config.mode ?? "auto";
    this.name = config.name ?? `Azure AI Speech (${this.region}, si-LK)`;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async transcribe(
    audio: Uint8Array,
    mimeType: string,
    opts?: TranscribeOptions
  ): Promise<TranscribeResult> {
    const baseMime = stripMimeParams(mimeType);
    const useShortAudio =
      this.mode === "short-audio" ||
      (this.mode === "auto" && isShortAudioMime(baseMime));

    if (useShortAudio) {
      return this.transcribeShortAudio(audio, baseMime, opts);
    }
    return this.transcribeFast(audio, baseMime, mimeType, opts);
  }

  private async transcribeShortAudio(
    audio: Uint8Array,
    baseMime: string,
    opts?: TranscribeOptions
  ): Promise<TranscribeResult> {
    if (!isShortAudioMime(baseMime)) {
      throw new SttError(
        `Azure Short Audio REST API (F0 free tier) only supports audio/wav and audio/ogg (received ${baseMime}).`,
        {
          code: "UNSUPPORTED_FORMAT",
          engineId: this.id
        }
      );
    }

    const startedAt = performance.now();
    const contentType =
      baseMime === "audio/ogg" ? "audio/ogg; codecs=opus" : "audio/wav";
    const url = `https://${encodeURIComponent(this.region)}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=si-LK&format=detailed`;

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": this.apiKey,
          Accept: "application/json",
          "Content-Type": contentType
        },
        body: new Uint8Array(audio),
        signal: opts?.signal
      });
    } catch (error) {
      throw new SttError(
        `Azure Short Audio network error: ${error instanceof Error ? error.message : String(error)}`,
        {
          code: "NETWORK_ERROR",
          engineId: this.id,
          cause: error
        }
      );
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    if (!response.ok) {
      const detail = await readTextSafe(response);
      throw mapAzureHttpError(response.status, detail, "short-audio");
    }

    let data: AzureShortAudioResponse;
    try {
      data = (await response.json()) as AzureShortAudioResponse;
    } catch (error) {
      throw new SttError("Azure Short Audio returned invalid JSON response", {
        code: "SERVER_ERROR",
        engineId: this.id,
        status: response.status,
        cause: error
      });
    }

    const durationSec =
      typeof data.Duration === "number" ? data.Duration / 10_000_000 : undefined;

    if (
      data.RecognitionStatus === "NoMatch" ||
      data.RecognitionStatus === "InitialSilenceTimeout" ||
      data.RecognitionStatus === "BabbleTimeout"
    ) {
      return {
        text: "",
        latencyMs,
        durationSec
      };
    }

    const top = data.NBest?.[0];
    const text = (top?.Display ?? data.DisplayText ?? "").trim();

    return {
      text,
      confidence: typeof top?.Confidence === "number" ? top.Confidence : undefined,
      latencyMs,
      durationSec
    };
  }

  private async transcribeFast(
    audio: Uint8Array,
    baseMime: string,
    rawMimeType: string,
    opts?: TranscribeOptions
  ): Promise<TranscribeResult> {
    const startedAt = performance.now();
    const url = `https://${encodeURIComponent(this.region)}.api.cognitive.microsoft.com/speechtotext/transcriptions:transcribe?api-version=2024-11-15`;
    const filename = opts?.filename ?? `audio${extensionForMime(rawMimeType)}`;
    const locales =
      opts?.languageHint === "si-en" ? ["si-LK", "en-US"] : ["si-LK"];

    const form = new FormData();
    form.append("audio", new Blob([new Uint8Array(audio)], { type: baseMime }), filename);
    form.append("definition", JSON.stringify({ locales }));

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": this.apiKey
        },
        body: form,
        signal: opts?.signal
      });
    } catch (error) {
      throw new SttError(
        `Azure Fast Transcription network error: ${error instanceof Error ? error.message : String(error)}`,
        {
          code: "NETWORK_ERROR",
          engineId: this.id,
          cause: error
        }
      );
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    if (!response.ok) {
      const detail = await readTextSafe(response);
      throw mapAzureHttpError(response.status, detail, "fast");
    }

    let data: AzureFastResponse;
    try {
      data = (await response.json()) as AzureFastResponse;
    } catch (error) {
      throw new SttError("Azure Fast Transcription returned invalid JSON response", {
        code: "SERVER_ERROR",
        engineId: this.id,
        status: response.status,
        cause: error
      });
    }

    const combinedText = data.combinedPhrases?.[0]?.text?.trim();
    const phraseText = data.phrases
      ?.map((phrase) => phrase.text?.trim() ?? "")
      .filter(Boolean)
      .join(" ")
      .trim();
    const text = combinedText || phraseText || "";

    const confidences = (data.phrases ?? [])
      .map((phrase) => phrase.confidence)
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    const confidence =
      confidences.length > 0
        ? confidences.reduce((sum, val) => sum + val, 0) / confidences.length
        : undefined;

    const durationSec =
      typeof data.durationMilliseconds === "number"
        ? data.durationMilliseconds / 1000
        : undefined;

    return {
      text,
      confidence,
      latencyMs,
      durationSec
    };
  }
}

function isShortAudioMime(baseMime: string): boolean {
  return (
    baseMime === "audio/wav" ||
    baseMime === "audio/wave" ||
    baseMime === "audio/x-wav" ||
    baseMime === "audio/ogg"
  );
}

async function readTextSafe(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text || response.statusText || `HTTP ${response.status}`;
  } catch {
    return response.statusText || `HTTP ${response.status}`;
  }
}

function mapAzureHttpError(
  status: number,
  detail: string,
  apiMode: "short-audio" | "fast"
): SttError {
  const f0Hint =
    apiMode === "fast"
      ? " Note: Azure F0 free tier only supports wav/ogg via Short Audio REST API; Fast Transcription (webm/m4a) requires Standard S0."
      : "";

  if (status === 401 || status === 403) {
    return new SttError(`Azure auth/tier error (${status}): ${detail}.${f0Hint}`, {
      code: "AUTH_ERROR",
      engineId: "azure-speech",
      status
    });
  }
  if (status === 429) {
    return new SttError(`Azure rate limit (${status}): ${detail}`, {
      code: "RATE_LIMIT",
      engineId: "azure-speech",
      status
    });
  }
  if (status === 415 || (status === 400 && /format|codec|unsupported|audio|content-type/i.test(detail))) {
    return new SttError(`Azure unsupported format (${status}): ${detail}.${f0Hint}`, {
      code: "UNSUPPORTED_FORMAT",
      engineId: "azure-speech",
      status
    });
  }
  if (status >= 400 && status < 500) {
    return new SttError(`Azure bad request (${status}): ${detail}.${f0Hint}`, {
      code: "BAD_REQUEST",
      engineId: "azure-speech",
      status
    });
  }
  return new SttError(`Azure server error (${status}): ${detail}`, {
    code: "SERVER_ERROR",
    engineId: "azure-speech",
    status
  });
}
