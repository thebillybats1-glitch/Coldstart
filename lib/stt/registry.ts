import { AzureSpeechAdapter, type AzureSpeechMode } from "./azure.js";
import {
  DEFAULT_GEMINI_MODEL,
  type GeminiEndpointMode,
  GeminiFlashAudioAdapter,
  parseApiKeys
} from "./gemini.js";
import { GroqWhisperAdapter } from "./groq.js";
import { SinhaSpeechHttpAdapter } from "./sinhaspeech.js";
import type { EngineId, FetchLike, SpeechToText } from "./types.js";

export interface EngineMetadata {
  id: EngineId;
  name: string;
  requiredEnv: readonly string[];
  freeTierLabel: string;
  paidRatePerHourUsd: number;
  defaultDelayMs: number;
}

export const ENGINE_CATALOG: readonly EngineMetadata[] = [
  {
    id: "groq-whisper-v3",
    name: "Groq Whisper Large v3",
    requiredEnv: ["GROQ_API_KEY"],
    freeTierLabel: "$0 (8 hrs/day, 2k req/day)",
    paidRatePerHourUsd: 0.111,
    defaultDelayMs: 250
  },
  {
    id: "groq-whisper-turbo",
    name: "Groq Whisper Large v3 Turbo",
    requiredEnv: ["GROQ_API_KEY"],
    freeTierLabel: "$0 (8 hrs/day, 2k req/day)",
    paidRatePerHourUsd: 0.04,
    defaultDelayMs: 250
  },
  {
    id: "gemini-flash-audio",
    name: "Google Gemini Flash Audio",
    requiredEnv: ["GEMINI_API_KEY"],
    freeTierLabel: "$0 (rate-limited free tier)",
    paidRatePerHourUsd: 0.3,
    defaultDelayMs: 600
  },
  {
    id: "sinhaspeech-http",
    name: "SinhaSpeech Whisper (HTTP)",
    requiredEnv: ["SINHASPEECH_API_URL"],
    freeTierLabel: "Custom endpoint (HF Space / Modal / Colab)",
    paidRatePerHourUsd: 0,
    defaultDelayMs: 100
  },
  {
    id: "azure-speech",
    name: "Azure AI Speech (si-LK)",
    requiredEnv: ["AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"],
    freeTierLabel: "$0 F0 (5 hrs/mo; wav/ogg short audio)",
    paidRatePerHourUsd: 1.0,
    defaultDelayMs: 200
  }
];

export interface ConfiguredEngine {
  meta: EngineMetadata;
  adapter: SpeechToText;
}

export interface SkippedEngine {
  meta: EngineMetadata;
  reason: string;
  missingEnv: string[];
}

export interface ResolveEnginesResult {
  configured: ConfiguredEngine[];
  skipped: SkippedEngine[];
}

export function getEngineMetadata(id: EngineId): EngineMetadata {
  const found = ENGINE_CATALOG.find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`Unknown engine ID: ${id}`);
  }
  return found;
}

export function resolveEngines(
  env: Record<string, string | undefined>,
  onlyIds?: readonly string[],
  fetchFn?: FetchLike
): ResolveEnginesResult {
  const validIds = new Set<string>(ENGINE_CATALOG.map((entry) => entry.id));

  let selectedIds: Set<EngineId> | null = null;
  if (onlyIds && onlyIds.length > 0) {
    const unknown = onlyIds.filter((id) => !validIds.has(id));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown engine ID(s): ${unknown.join(", ")}. Valid engine IDs: ${ENGINE_CATALOG.map((e) => e.id).join(", ")}`
      );
    }
    selectedIds = new Set(onlyIds as EngineId[]);
  }

  const configured: ConfiguredEngine[] = [];
  const skipped: SkippedEngine[] = [];

  for (const meta of ENGINE_CATALOG) {
    if (selectedIds && !selectedIds.has(meta.id)) {
      continue;
    }

    const missingEnv = meta.requiredEnv.filter((key) =>
      key === "GEMINI_API_KEY"
        ? parseApiKeys(env[key]).length === 0
        : !hasValue(env[key])
    );
    if (missingEnv.length > 0) {
      skipped.push({
        meta,
        missingEnv,
        reason: `Missing ${missingEnv.join(", ")}`
      });
      continue;
    }

    const adapter = instantiateAdapter(meta, env, fetchFn);
    configured.push({
      meta: {
        ...meta,
        name: adapter.name
      },
      adapter
    });
  }

  return { configured, skipped };
}

function hasValue(val: string | undefined): val is string {
  return typeof val === "string" && val.trim().length > 0;
}

function instantiateAdapter(
  meta: EngineMetadata,
  env: Record<string, string | undefined>,
  fetchFn?: FetchLike
): SpeechToText {
  switch (meta.id) {
    case "groq-whisper-v3":
      return new GroqWhisperAdapter({
        id: "groq-whisper-v3",
        name: meta.name,
        model: "whisper-large-v3",
        apiKey: env.GROQ_API_KEY!.trim(),
        fetchFn
      });
    case "groq-whisper-turbo":
      return new GroqWhisperAdapter({
        id: "groq-whisper-turbo",
        name: meta.name,
        model: "whisper-large-v3-turbo",
        apiKey: env.GROQ_API_KEY!.trim(),
        fetchFn
      });
    case "gemini-flash-audio": {
      const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
      const rawEndpoint = env.GEMINI_ENDPOINT?.trim().toLowerCase();
      const endpoint: GeminiEndpointMode =
        rawEndpoint === "vertex" ? "vertex" : "ai-studio";
      return new GeminiFlashAudioAdapter({
        apiKeys: parseApiKeys(env.GEMINI_API_KEY),
        model,
        endpoint,
        fetchFn
      });
    }
    case "sinhaspeech-http": {
      const parsedTimeout = Number.parseInt(env.SINHASPEECH_TIMEOUT_MS?.trim() ?? "", 10);
      const timeoutMs =
        Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : undefined;
      return new SinhaSpeechHttpAdapter({
        endpointUrl: env.SINHASPEECH_API_URL!.trim(),
        token: env.SINHASPEECH_API_TOKEN,
        timeoutMs,
        healthUrl: env.SINHASPEECH_HEALTH_URL?.trim() || undefined,
        fetchFn
      });
    }
    case "azure-speech": {
      const rawMode = env.AZURE_SPEECH_MODE?.trim().toLowerCase();
      const mode: AzureSpeechMode =
        rawMode === "short-audio" || rawMode === "fast" ? rawMode : "auto";
      return new AzureSpeechAdapter({
        apiKey: env.AZURE_SPEECH_KEY!.trim(),
        region: env.AZURE_SPEECH_REGION!.trim(),
        mode,
        fetchFn
      });
    }
    case "whisper-native":
      throw new Error(
        "whisper-native runs on-device via Capacitor Android and cannot be instantiated on the Node server."
      );
  }
}
