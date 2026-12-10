import type {
  HealthResponse,
  HistoryTurn,
  ReplyRegister,
  ToSinhalaResponse,
  TranscribeResponse,
  TranslateAndSuggestResponse
} from "../../shared/types";

export class ApiClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
  }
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

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as HealthResponse;
}

export async function warmupStt(accessCode?: string): Promise<void> {
  try {
    await fetch("/api/warmup", {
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
}): Promise<TranscribeResponse> {
  const query = new URLSearchParams();
  if (params.engine) query.set("engine", params.engine);
  query.set("languageHint", params.languageHint ?? "si-en");

  const res = await fetch(`/api/transcribe?${query.toString()}`, {
    method: "POST",
    headers: buildHeaders(params.accessCode, {
      "Content-Type": params.mimeType || "audio/webm"
    }),
    body: params.blob
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TranscribeResponse;
}

export async function translateAndSuggestApi(params: {
  sinhalaText: string;
  history: HistoryTurn[];
  conversationNote?: string;
  accessCode?: string;
}): Promise<TranslateAndSuggestResponse> {
  const res = await fetch("/api/translate-and-suggest", {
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
}): Promise<ToSinhalaResponse> {
  const res = await fetch("/api/to-sinhala", {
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
