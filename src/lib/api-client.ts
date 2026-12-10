import type {
  HealthResponse,
  HistoryTurn,
  ReplyRegister,
  ToSinhalaResponse,
  TranscribeResponse,
  TranslateAndSuggestResponse
} from "../../shared/types";
import { buildApiUrl, resolveApiBaseUrl } from "./platform";

export class ApiClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
  }
}

export function isNetworkUnreachableError(err: unknown): boolean {
  if (err instanceof ApiClientError) {
    return err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof DOMException && err.name === "AbortError") {
    return true;
  }
  if (err instanceof Error) {
    return /network|failed to fetch|load failed|offline|timeout|timed out|abort/i.test(
      err.message
    );
  }
  return false;
}

function buildHeaders(
  accessCode?: string,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (accessCode?.trim()) {
    headers["X-App-Code"] = accessCode.trim();
  }
  return headers;
}

async function parseError(res: Response): Promise<ApiClientError> {
  try {
    const data = (await res.json()) as { error?: string };
    return new ApiClientError(data.error || res.statusText || "Request failed", res.status);
  } catch {
    return new ApiClientError(res.statusText || `HTTP ${res.status}`, res.status);
  }
}

export async function fetchHealth(opts?: {
  apiBaseUrl?: string;
}): Promise<HealthResponse> {
  const baseUrl = resolveApiBaseUrl({ override: opts?.apiBaseUrl });
  const res = await fetch(buildApiUrl("/api/health", baseUrl));
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as HealthResponse;
}

export async function warmupStt(
  accessCode?: string,
  apiBaseUrl?: string
): Promise<void> {
  try {
    const baseUrl = resolveApiBaseUrl({ override: apiBaseUrl });
    await fetch(buildApiUrl("/api/warmup", baseUrl), {
      method: "POST",
      headers: buildHeaders(accessCode)
    });
  } catch {
    // Best-effort background warmup; ignore network or offline errors
  }
}

export async function transcribeAudio(params: {
  blob: Blob;
  mimeType: string;
  engine?: string;
  languageHint?: "si" | "si-en" | "si-en-live";
  accessCode?: string;
  apiBaseUrl?: string;
}): Promise<TranscribeResponse> {
  const query = new URLSearchParams();
  if (params.engine) query.set("engine", params.engine);
  query.set("languageHint", params.languageHint ?? "si-en");

  const baseUrl = resolveApiBaseUrl({ override: params.apiBaseUrl });
  const res = await fetch(
    buildApiUrl(`/api/transcribe?${query.toString()}`, baseUrl),
    {
      method: "POST",
      headers: buildHeaders(params.accessCode, {
        "Content-Type": params.mimeType || "audio/webm"
      }),
      body: params.blob
    }
  );
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TranscribeResponse;
}

export async function translateAndSuggestApi(params: {
  sinhalaText: string;
  history: HistoryTurn[];
  conversationNote?: string;
  accessCode?: string;
  apiBaseUrl?: string;
}): Promise<TranslateAndSuggestResponse> {
  const baseUrl = resolveApiBaseUrl({ override: params.apiBaseUrl });
  const res = await fetch(buildApiUrl("/api/translate-and-suggest", baseUrl), {
    method: "POST",
    headers: buildHeaders(params.accessCode, {
      "Content-Type": "application/json"
    }),
    body: JSON.stringify({
      sinhalaText: params.sinhalaText,
      history: params.history,
      conversationNote: params.conversationNote
    })
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TranslateAndSuggestResponse;
}

export async function toSinhalaApi(params: {
  englishText: string;
  register: ReplyRegister;
  history: HistoryTurn[];
  conversationNote?: string;
  accessCode?: string;
  apiBaseUrl?: string;
}): Promise<ToSinhalaResponse> {
  const baseUrl = resolveApiBaseUrl({ override: params.apiBaseUrl });
  const res = await fetch(buildApiUrl("/api/to-sinhala", baseUrl), {
    method: "POST",
    headers: buildHeaders(params.accessCode, {
      "Content-Type": "application/json"
    }),
    body: JSON.stringify({
      englishText: params.englishText,
      register: params.register,
      history: params.history,
      conversationNote: params.conversationNote
    })
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as ToSinhalaResponse;
}
