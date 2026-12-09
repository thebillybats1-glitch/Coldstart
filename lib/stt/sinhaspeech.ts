import { extensionForMime, stripMimeParams } from "./mime.js";
import {
  type FetchLike,
  type SpeechToText,
  SttError,
  type TranscribeOptions,
  type TranscribeResult
} from "./types.js";

export interface SinhaSpeechAdapterConfig {
  endpointUrl: string;
  token?: string;
  name?: string;
  fetchFn?: FetchLike;
}

interface SinhaSpeechResponse {
  text?: string;
  confidence?: number;
  duration?: number;
  durationSec?: number;
  error?: string;
}

export class SinhaSpeechHttpAdapter implements SpeechToText {
  readonly id = "sinhaspeech-http" as const;
  readonly name: string;
  private readonly endpointUrl: string;
  private readonly token?: string;
  private readonly fetchFn: FetchLike;

  constructor(config: SinhaSpeechAdapterConfig) {
    this.endpointUrl = config.endpointUrl.trim();
    this.token = config.token?.trim() || undefined;
    this.name = config.name ?? "SinhaSpeech Whisper (HTTP)";
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async transcribe(
    audio: Uint8Array,
    mimeType: string,
    opts?: TranscribeOptions
  ): Promise<TranscribeResult> {
    const startedAt = performance.now();
    const cleanMime = stripMimeParams(mimeType);
    const filename = opts?.filename ?? `audio${extensionForMime(mimeType)}`;

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(audio)], { type: cleanMime }), filename);
    form.append("language", "si");

    const headers: Record<string, string> = {};
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    let response: Response;
    try {
      response = await this.fetchFn(this.endpointUrl, {
        method: "POST",
        headers,
        body: form,
        signal: opts?.signal ?? AbortSignal.timeout(45_000)
      });
    } catch (error) {
      throw new SttError(
        `SinhaSpeech HTTP network error: ${error instanceof Error ? error.message : String(error)}`,
        {
          code: "NETWORK_ERROR",
          engineId: this.id,
          cause: error
        }
      );
    }

    const latencyMs = Math.round(performance.now() - startedAt);

    if (!response.ok) {
      const detail = await response.text().catch(() => response.statusText);
      const code =
        response.status === 401 || response.status === 403
          ? "AUTH_ERROR"
          : response.status === 429
            ? "RATE_LIMIT"
            : response.status === 415
              ? "UNSUPPORTED_FORMAT"
              : response.status >= 400 && response.status < 500
                ? "BAD_REQUEST"
                : "SERVER_ERROR";

      throw new SttError(`SinhaSpeech HTTP error (${response.status}): ${detail}`, {
        code,
        engineId: this.id,
        status: response.status
      });
    }

    let data: SinhaSpeechResponse;
    try {
      data = (await response.json()) as SinhaSpeechResponse;
    } catch (error) {
      throw new SttError("SinhaSpeech HTTP returned invalid JSON response", {
        code: "SERVER_ERROR",
        engineId: this.id,
        status: response.status,
        cause: error
      });
    }

    return {
      text: (data.text ?? "").trim(),
      confidence: typeof data.confidence === "number" ? data.confidence : undefined,
      latencyMs,
      durationSec:
        typeof data.durationSec === "number"
          ? data.durationSec
          : typeof data.duration === "number"
            ? data.duration
            : undefined
    };
  }
}
