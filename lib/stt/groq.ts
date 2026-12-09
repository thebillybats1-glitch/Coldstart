import { extensionForMime, stripMimeParams } from "./mime.js";
import {
  clamp01,
  type EngineId,
  type FetchLike,
  type SpeechToText,
  SttError,
  type TranscribeOptions,
  type TranscribeResult
} from "./types.js";

export type GroqWhisperModel = "whisper-large-v3" | "whisper-large-v3-turbo";

export interface GroqAdapterConfig {
  id: Extract<EngineId, "groq-whisper-v3" | "groq-whisper-turbo">;
  name: string;
  model: GroqWhisperModel;
  apiKey: string;
  fetchFn?: FetchLike;
}

interface GroqSegment {
  avg_logprob?: number;
}

interface GroqVerboseJsonResponse {
  text?: string;
  duration?: number;
  segments?: GroqSegment[];
}

interface GroqErrorBody {
  error?: {
    message?: string;
  };
}

const GROQ_TRANSCRIPTIONS_URL = "https://api.groq.com/openai/v1/audio/transcriptions";

export class GroqWhisperAdapter implements SpeechToText {
  readonly id: Extract<EngineId, "groq-whisper-v3" | "groq-whisper-turbo">;
  readonly name: string;
  private readonly model: GroqWhisperModel;
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;

  constructor(config: GroqAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.model = config.model;
    this.apiKey = config.apiKey;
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
    form.append("model", this.model);
    form.append("language", "si");
    form.append("response_format", "verbose_json");
    form.append("temperature", "0");

    let response: Response;
    try {
      response = await this.fetchFn(GROQ_TRANSCRIPTIONS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`
        },
        body: form,
        signal: opts?.signal
      });
    } catch (error) {
      throw new SttError(
        `Groq network error (${this.model}): ${error instanceof Error ? error.message : String(error)}`,
        {
          code: "NETWORK_ERROR",
          engineId: this.id,
          cause: error
        }
      );
    }

    const latencyMs = Math.round(performance.now() - startedAt);

    if (!response.ok) {
      const detail = await readErrorMessage(response);
      throw mapGroqHttpError(this.id, response.status, detail);
    }

    let data: GroqVerboseJsonResponse;
    try {
      data = (await response.json()) as GroqVerboseJsonResponse;
    } catch (error) {
      throw new SttError("Groq returned invalid JSON response", {
        code: "SERVER_ERROR",
        engineId: this.id,
        status: response.status,
        cause: error
      });
    }

    const text = (data.text ?? "").trim();
    const durationSec = typeof data.duration === "number" ? data.duration : undefined;
    const confidence = computeSegmentConfidence(data.segments);

    return {
      text,
      confidence,
      latencyMs,
      durationSec
    };
  }
}

function computeSegmentConfidence(segments?: GroqSegment[]): number | undefined {
  if (!Array.isArray(segments) || segments.length === 0) {
    return undefined;
  }
  const logProbs = segments
    .map((segment) => segment.avg_logprob)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (logProbs.length === 0) {
    return undefined;
  }
  const meanLogProb = logProbs.reduce((sum, val) => sum + val, 0) / logProbs.length;
  return clamp01(Math.exp(meanLogProb));
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const raw = await response.text();
    if (!raw) return response.statusText || `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(raw) as GroqErrorBody;
      return parsed.error?.message || raw;
    } catch {
      return raw;
    }
  } catch {
    return response.statusText || `HTTP ${response.status}`;
  }
}

function mapGroqHttpError(
  engineId: Extract<EngineId, "groq-whisper-v3" | "groq-whisper-turbo">,
  status: number,
  detail: string
): SttError {
  if (status === 401 || status === 403) {
    return new SttError(`Groq auth error (${status}): ${detail}`, {
      code: "AUTH_ERROR",
      engineId,
      status
    });
  }
  if (status === 429) {
    return new SttError(`Groq rate limit (${status}): ${detail}`, {
      code: "RATE_LIMIT",
      engineId,
      status
    });
  }
  if (status === 415 || (status === 400 && /format|codec|file|media|invalid audio/i.test(detail))) {
    return new SttError(`Groq unsupported audio format (${status}): ${detail}`, {
      code: "UNSUPPORTED_FORMAT",
      engineId,
      status
    });
  }
  if (status >= 400 && status < 500) {
    return new SttError(`Groq bad request (${status}): ${detail}`, {
      code: "BAD_REQUEST",
      engineId,
      status
    });
  }
  return new SttError(`Groq server error (${status}): ${detail}`, {
    code: "SERVER_ERROR",
    engineId,
    status
  });
}
