import { extensionForMime, stripMimeParams } from "./mime.js";
import {
  type FetchLike,
  type SpeechToText,
  SttError,
  type TranscribeOptions,
  type TranscribeResult
} from "./types.js";

export const DEFAULT_SINHASPEECH_TIMEOUT_MS = 30_000;

export interface SinhaSpeechAdapterConfig {
  endpointUrl: string;
  token?: string;
  name?: string;
  timeoutMs?: number;
  healthUrl?: string;
  fetchFn?: FetchLike;
}

export function deriveHealthUrl(endpointUrl: string): string {
  const url = new URL(endpointUrl.trim());
  if (url.pathname.endsWith("/transcribe")) {
    url.pathname = `${url.pathname.slice(0, -"/transcribe".length)}/health`;
  } else {
    url.pathname = "/health";
  }
  url.search = "";
  url.hash = "";
  return url.toString();
}

interface SinhaSpeechResponse {
  text?: string;
  confidence?: number;
  duration?: number;
  durationSec?: number;
  error?: string;
}

export interface SinhaSpeechWarmupResult {
  ok: boolean;
  status?: number;
  latencyMs: number;
}

export class SinhaSpeechHttpAdapter implements SpeechToText {
  readonly id = "sinhaspeech-http" as const;
  readonly name: string;
  private readonly endpointUrl: string;
  private readonly healthUrl: string;
  private readonly token?: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: FetchLike;

  constructor(config: SinhaSpeechAdapterConfig) {
    this.endpointUrl = config.endpointUrl.trim();
    this.healthUrl = config.healthUrl?.trim() || deriveHealthUrl(this.endpointUrl);
    this.token = config.token?.trim() || undefined;
    this.name = config.name ?? "SinhaSpeech Whisper (HTTP)";
    this.timeoutMs =
      typeof config.timeoutMs === "number" && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
        ? config.timeoutMs
        : DEFAULT_SINHASPEECH_TIMEOUT_MS;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async warmup(signal?: AbortSignal): Promise<SinhaSpeechWarmupResult> {
    const startedAt = performance.now();
    const headers: Record<string, string> = {};
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    try {
      const response = await this.fetchFn(this.healthUrl, {
        method: "GET",
        headers,
        signal: signal ?? AbortSignal.timeout(25_000)
      });
      return {
        ok: response.ok,
        status: response.status,
        latencyMs: Math.round(performance.now() - startedAt)
      };
    } catch {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - startedAt)
      };
    }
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
        signal: opts?.signal ?? AbortSignal.timeout(this.timeoutMs)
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
