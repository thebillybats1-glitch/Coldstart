import type { FetchLike } from "../stt/types.js";
import { LlmError, type LlmClient } from "./types.js";

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";

export interface AnthropicLlmConfig {
  apiKey: string;
  model?: string;
  fetchFn?: FetchLike;
}

interface AnthropicResponse {
  content?: Array<{
    type?: string;
    text?: string;
  }>;
  error?: {
    message?: string;
  };
}

export class AnthropicLlmClient implements LlmClient {
  readonly provider = "anthropic" as const;
  readonly model: string;
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;

  constructor(config: AnthropicLlmConfig) {
    this.apiKey = config.apiKey.trim();
    this.model = config.model?.trim() || DEFAULT_ANTHROPIC_MODEL;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async generateJson(systemPrompt: string, userPrompt: string): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchFn("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 1024,
          temperature: 0.2,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }]
        }),
        signal: AbortSignal.timeout(45_000)
      });
    } catch (error) {
      throw new LlmError(
        `Anthropic network error (${this.model}): ${error instanceof Error ? error.message : String(error)}`,
        {
          code: "NETWORK_ERROR",
          provider: this.provider,
          cause: error
        }
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => response.statusText);
      const code =
        response.status === 401 || response.status === 403
          ? "AUTH_ERROR"
          : response.status === 429
            ? "RATE_LIMIT"
            : response.status >= 400 && response.status < 500
              ? "BAD_REQUEST"
              : "SERVER_ERROR";

      throw new LlmError(`Anthropic error (${response.status}): ${detail}`, {
        code,
        provider: this.provider,
        status: response.status
      });
    }

    let data: AnthropicResponse;
    try {
      data = (await response.json()) as AnthropicResponse;
    } catch (error) {
      throw new LlmError("Anthropic returned invalid JSON envelope", {
        code: "SERVER_ERROR",
        provider: this.provider,
        status: response.status,
        cause: error
      });
    }

    return (data.content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text ?? "")
      .join("")
      .trim();
  }
}
