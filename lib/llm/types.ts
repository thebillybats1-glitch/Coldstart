export type LlmProvider = "gemini" | "anthropic";

export interface LlmClient {
  readonly provider: LlmProvider;
  readonly model: string;
  generateJson(systemPrompt: string, userPrompt: string): Promise<string>;
}

export type LlmErrorCode =
  | "AUTH_ERROR"
  | "RATE_LIMIT"
  | "SERVER_ERROR"
  | "BAD_REQUEST"
  | "VALIDATION_ERROR"
  | "NETWORK_ERROR";

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly provider: LlmProvider;
  readonly status?: number;

  constructor(
    message: string,
    opts: {
      code: LlmErrorCode;
      provider: LlmProvider;
      status?: number;
      cause?: unknown;
    }
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "LlmError";
    this.code = opts.code;
    this.provider = opts.provider;
    this.status = opts.status;
  }
}
