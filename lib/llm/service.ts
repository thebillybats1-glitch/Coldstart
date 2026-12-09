import type { z } from "zod";
import {
  ToSinhalaRequestSchema,
  ToSinhalaResponseSchema,
  TranslateAndSuggestRequestSchema,
  TranslateAndSuggestResponseSchema
} from "../../shared/schemas.js";
import type {
  ToSinhalaResponse,
  TranslateAndSuggestResponse
} from "../../shared/types.js";
import {
  DEFAULT_GEMINI_MODEL,
  type GeminiEndpointMode,
  parseApiKeys
} from "../stt/gemini.js";
import type { FetchLike } from "../stt/types.js";
import { AnthropicLlmClient, DEFAULT_ANTHROPIC_MODEL } from "./anthropic-llm.js";
import { GeminiLlmClient } from "./gemini-llm.js";
import {
  buildToSinhalaPrompts,
  buildTranslateAndSuggestPrompts
} from "./prompts.js";
import { LlmError, type LlmClient } from "./types.js";

export function resolveLlmClient(
  env: Record<string, string | undefined>,
  fetchFn?: FetchLike
): LlmClient | null {
  const preferred = env.LLM_PROVIDER?.trim().toLowerCase();
  const geminiKeys = parseApiKeys(env.GEMINI_API_KEY);
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();

  if (preferred === "anthropic") {
    if (!anthropicKey) return null;
    return new AnthropicLlmClient({
      apiKey: anthropicKey,
      model: env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL,
      fetchFn
    });
  }

  if (geminiKeys.length > 0) {
    const rawEndpoint = env.GEMINI_ENDPOINT?.trim().toLowerCase();
    const endpoint: GeminiEndpointMode =
      rawEndpoint === "vertex" ? "vertex" : "ai-studio";
    const model =
      env.GEMINI_LLM_MODEL?.trim() ||
      env.GEMINI_MODEL?.trim() ||
      DEFAULT_GEMINI_MODEL;

    return new GeminiLlmClient({
      apiKeys: geminiKeys,
      model,
      endpoint,
      fetchFn
    });
  }

  if (anthropicKey) {
    return new AnthropicLlmClient({
      apiKey: anthropicKey,
      model: env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL,
      fetchFn
    });
  }

  return null;
}

export function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1]!.trim() : trimmed;
}

async function generateValidatedJson<T>(
  client: LlmClient,
  systemPrompt: string,
  userPrompt: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>
): Promise<T> {
  let attemptPrompt = userPrompt;
  let lastErrorMsg = "Invalid JSON response";

  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await client.generateJson(systemPrompt, attemptPrompt);
    const cleaned = stripJsonCodeFences(raw);

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(cleaned);
    } catch (err) {
      lastErrorMsg = `Malformed JSON: ${err instanceof Error ? err.message : String(err)}`;
      attemptPrompt = `${userPrompt}\n\nYour previous output was not valid JSON (${lastErrorMsg}). Return ONLY valid JSON matching the schema.`;
      continue;
    }

    const validated = schema.safeParse(parsedJson);
    if (validated.success) {
      return validated.data;
    }

    lastErrorMsg = validated.error.issues
      .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
      .join("; ");
    attemptPrompt = `${userPrompt}\n\nYour previous JSON failed schema validation (${lastErrorMsg}). Fix the fields and return ONLY valid JSON.`;
  }

  throw new LlmError(
    `LLM failed schema validation after retry: ${lastErrorMsg}`,
    {
      code: "VALIDATION_ERROR",
      provider: client.provider
    }
  );
}

export async function translateAndSuggest(
  client: LlmClient,
  input: z.infer<typeof TranslateAndSuggestRequestSchema>
): Promise<TranslateAndSuggestResponse> {
  const req = TranslateAndSuggestRequestSchema.parse(input);
  const { systemPrompt, userPrompt } = buildTranslateAndSuggestPrompts(req);
  return generateValidatedJson(
    client,
    systemPrompt,
    userPrompt,
    TranslateAndSuggestResponseSchema
  );
}

export async function toSinhala(
  client: LlmClient,
  input: z.infer<typeof ToSinhalaRequestSchema>
): Promise<ToSinhalaResponse> {
  const req = ToSinhalaRequestSchema.parse(input);
  const { systemPrompt, userPrompt } = buildToSinhalaPrompts(req);
  const result = await generateValidatedJson(
    client,
    systemPrompt,
    userPrompt,
    ToSinhalaResponseSchema
  );
  return {
    ...result,
    register: req.register
  };
}
