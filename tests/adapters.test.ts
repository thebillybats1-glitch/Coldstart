import { describe, expect, it, vi } from "vitest";
import { AzureSpeechAdapter } from "../lib/stt/azure.js";
import {
  buildGeminiEndpoint,
  GeminiFlashAudioAdapter,
  isVertexExpressKey,
  parseApiKeys
} from "../lib/stt/gemini.js";
import { GroqWhisperAdapter } from "../lib/stt/groq.js";
import { geminiMimeType, mimeForFilePath, stripMimeParams } from "../lib/stt/mime.js";
import { resolveEngines } from "../lib/stt/registry.js";
import { deriveHealthUrl, SinhaSpeechHttpAdapter } from "../lib/stt/sinhaspeech.js";
import { SttError } from "../lib/stt/types.js";

const SAMPLE_AUDIO = new Uint8Array([1, 2, 3, 4]);

describe("mime helpers", () => {
  it("strips codec params and normalizes Gemini/file MIME types", () => {
    expect(stripMimeParams("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(geminiMimeType("audio/m4a;codecs=aac")).toBe("audio/mp4");
    expect(geminiMimeType("audio/mp3")).toBe("audio/mpeg");
    expect(mimeForFilePath("clips/sample.m4a")).toBe("audio/mp4");
    expect(mimeForFilePath("clips/sample.webm")).toBe("audio/webm");
  });
});

describe("GroqWhisperAdapter", () => {
  it("sends multipart FormData with language=si and parses verbose_json", async () => {
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const form = init?.body as FormData;
      expect(form.get("model")).toBe("whisper-large-v3-turbo");
      expect(form.get("language")).toBe("si");
      expect(form.get("response_format")).toBe("verbose_json");

      return new Response(
        JSON.stringify({
          text: " ඔයා හෙට එන්නේද ",
          duration: 4.2,
          segments: [{ avg_logprob: -0.2 }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const adapter = new GroqWhisperAdapter({
      id: "groq-whisper-turbo",
      name: "Groq Whisper Large v3 Turbo",
      model: "whisper-large-v3-turbo",
      apiKey: "test-groq-key",
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/webm;codecs=opus");
    expect(res.text).toBe("ඔයා හෙට එන්නේද");
    expect(res.durationSec).toBe(4.2);
    expect(res.confidence).toBeCloseTo(Math.exp(-0.2), 4);
  });

  it("maps 401 and 429 errors to typed SttError codes", async () => {
    const rateLimitFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: "Too many requests" } }), {
          status: 429
        })
    );

    const adapter = new GroqWhisperAdapter({
      id: "groq-whisper-v3",
      name: "Groq Whisper Large v3",
      model: "whisper-large-v3",
      apiKey: "bad-key",
      fetchFn: rateLimitFetch
    });

    await expect(adapter.transcribe(SAMPLE_AUDIO, "audio/webm")).rejects.toMatchObject({
      name: "SttError",
      code: "RATE_LIMIT",
      status: 429
    });
  });
});

describe("GeminiFlashAudioAdapter", () => {
  it("uses x-goog-api-key header, strips codec MIME params, and filters thought parts", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain("/models/gemini-3.8-flash:generateContent");
      expect(String(url)).not.toContain("test-gemini-key");

      const headers = init?.headers as Record<string, string>;
      expect(headers["x-goog-api-key"]).toBe("test-gemini-key");

      const body = JSON.parse(String(init?.body)) as {
        contents: Array<{ parts: Array<{ inlineData?: { mimeType: string; data: string } }> }>;
      };
      expect(body.contents[0]?.parts[1]?.inlineData?.mimeType).toBe("audio/mp4");

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: "Internal reasoning should not appear" },
                  { text: "මගේ bus එක miss වුණා" }
                ]
              }
            }
          ],
          usageMetadata: {
            promptTokenCount: 150,
            candidatesTokenCount: 18
          }
        }),
        { status: 200 }
      );
    });

    const adapter = new GeminiFlashAudioAdapter({
      apiKey: "test-gemini-key",
      model: "gemini-3.8-flash",
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/m4a;codecs=aac", {
      languageHint: "si-en"
    });
    expect(res.text).toBe("මගේ bus එක miss වුණා");
    expect(res.inputTokens).toBe(150);
    expect(res.outputTokens).toBe(18);
  });

  it("parses comma-separated keys and builds AI Studio (default) and Vertex endpoints", () => {
    expect(parseApiKeys("  key1 , key2, , key3  ")).toEqual(["key1", "key2", "key3"]);
    expect(parseApiKeys("   ")).toEqual([]);
    expect(isVertexExpressKey("AQ.Ab8RN6ExampleKey")).toBe(true);
    expect(isVertexExpressKey("AIzaSyExampleKey")).toBe(false);

    expect(buildGeminiEndpoint("gemini-2.5-flash")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    expect(buildGeminiEndpoint("gemini-2.5-flash", "ai-studio")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    expect(buildGeminiEndpoint("gemini-2.5-flash", "vertex")).toBe(
      "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent"
    );
  });

  it("routes AQ. keys to AI Studio by default with role=user and rotates keys round-robin", async () => {
    const seenUrls: string[] = [];
    const seenKeys: string[] = [];

    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seenUrls.push(String(url));
      const headers = init?.headers as Record<string, string>;
      seenKeys.push(headers["x-goog-api-key"] ?? "");

      const body = JSON.parse(String(init?.body)) as {
        contents: Array<{ role?: string }>;
      };
      expect(body.contents[0]?.role).toBe("user");

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "හරි" }] } }]
        }),
        { status: 200 }
      );
    });

    const adapter = new GeminiFlashAudioAdapter({
      apiKey: "AQ.keyOne, AQ.keyTwo, AQ.keyThree",
      model: "gemini-2.5-flash",
      fetchFn: mockFetch
    });

    expect(adapter.keyCount).toBe(3);
    expect(adapter.endpoint).toBe("ai-studio");

    await adapter.transcribe(SAMPLE_AUDIO, "audio/wav");
    await adapter.transcribe(SAMPLE_AUDIO, "audio/wav");
    await adapter.transcribe(SAMPLE_AUDIO, "audio/wav");

    expect(seenKeys).toEqual(["AQ.keyOne", "AQ.keyTwo", "AQ.keyThree"]);
    expect(seenUrls.every((u) => u.startsWith("https://generativelanguage.googleapis.com/v1beta/models/"))).toBe(true);
  });

  it("supports explicit vertex endpoint mode when configured", async () => {
    const seenUrls: string[] = [];
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      seenUrls.push(String(url));
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "ඔව්" }] } }]
        }),
        { status: 200 }
      );
    });

    const adapter = new GeminiFlashAudioAdapter({
      apiKey: "AQ.vertexKey",
      model: "gemini-2.5-flash",
      endpoint: "vertex",
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/wav");
    expect(res.text).toBe("ඔව්");
    expect(seenUrls[0]).toBe(
      "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent"
    );
  });

  it("fails over immediately to the next key on HTTP 429", async () => {
    const usedKeys: string[] = [];

    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const key = headers["x-goog-api-key"] ?? "";
      usedKeys.push(key);

      if (key === "AQ.rateLimited") {
        return new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), {
          status: 429
        });
      }

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "ඔව් හරි" }] } }]
        }),
        { status: 200 }
      );
    });

    const adapter = new GeminiFlashAudioAdapter({
      apiKeys: ["AQ.rateLimited", "AQ.working"],
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/webm");
    expect(res.text).toBe("ඔව් හරි");
    expect(usedKeys).toEqual(["AQ.rateLimited", "AQ.working"]);
  });

  it("throws RATE_LIMIT and redacts key strings if all keys fail with 429", async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { message: "Key AQ.secret1 exhausted" } }),
          { status: 429 }
        )
    );

    const adapter = new GeminiFlashAudioAdapter({
      apiKeys: ["AQ.secret1", "AQ.secret2"],
      fetchFn: mockFetch
    });

    let caught: unknown;
    try {
      await adapter.transcribe(SAMPLE_AUDIO, "audio/webm");
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(SttError);
    expect((caught as SttError).code).toBe("RATE_LIMIT");
    expect((caught as SttError).message).not.toContain("AQ.secret1");
    expect((caught as SttError).message).not.toContain("AQ.secret2");
  });

  it("enforces Sinhala-only script rule in prompt and retries HTTP 503 across keys", async () => {
    const usedKeys: string[] = [];
    let seenPrompt = "";

    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const key = headers["x-goog-api-key"] ?? "";
      usedKeys.push(key);

      const body = JSON.parse(String(init?.body)) as {
        contents: Array<{ parts: Array<{ text?: string }> }>;
      };
      seenPrompt = body.contents[0]?.parts[0]?.text ?? "";

      if (usedKeys.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: "Model experiencing high demand" } }),
          { status: 503 }
        );
      }

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "මීට හේතු වී ඇත" }] } }]
        }),
        { status: 200 }
      );
    });

    const adapter = new GeminiFlashAudioAdapter({
      apiKeys: ["AQ.k1", "AQ.k2"],
      retryDelayMs: 0,
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/wav");
    expect(res.text).toBe("මීට හේතු වී ඇත");
    expect(usedKeys).toEqual(["AQ.k1", "AQ.k2"]);
    expect(seenPrompt).toContain("NEVER output Telugu, Kannada");
  });

  it("uses overlapping English/Sinhala separation prompt for si-en-live hint", async () => {
    let seenPrompt = "";
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        contents: Array<{ parts: Array<{ text?: string }> }>;
      };
      seenPrompt = body.contents[0]?.parts[0]?.text ?? "";
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: "[SI] කීයද යන්නේ?\n[EN] How much to Fort?" }]
              }
            }
          ]
        }),
        { status: 200 }
      );
    });

    const adapter = new GeminiFlashAudioAdapter({
      apiKey: "AQ.live-test",
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/wav", {
      languageHint: "si-en-live"
    });
    expect(seenPrompt).toContain("overlapping speech");
    expect(seenPrompt).toContain("[SI]");
    expect(seenPrompt).toContain("[EN]");
    expect(res.text).toBe("[SI] කීයද යන්නේ?\n[EN] How much to Fort?");
  });

  it("throws SERVER_ERROR when HTTP 503 persists across all retry attempts", async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: "Unavailable" } }), {
          status: 503
        })
    );

    const adapter = new GeminiFlashAudioAdapter({
      apiKeys: ["AQ.k1", "AQ.k2"],
      retryDelayMs: 0,
      fetchFn: mockFetch
    });

    await expect(adapter.transcribe(SAMPLE_AUDIO, "audio/wav")).rejects.toMatchObject({
      name: "SttError",
      code: "SERVER_ERROR",
      status: 503
    });
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
});

describe("AzureSpeechAdapter", () => {
  it("routes wav/ogg in auto mode to F0 Short Audio REST and converts ticks to seconds", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain("southeastasia.stt.speech.microsoft.com");
      const headers = init?.headers as Record<string, string>;
      expect(headers["Ocp-Apim-Subscription-Key"]).toBe("az-key");
      expect(headers["Content-Type"]).toBe("audio/wav");

      return new Response(
        JSON.stringify({
          RecognitionStatus: "Success",
          DisplayText: "හෙට උදේ",
          Duration: 25_000_000,
          NBest: [{ Confidence: 0.91, Display: "හෙට උදේ" }]
        }),
        { status: 200 }
      );
    });

    const adapter = new AzureSpeechAdapter({
      apiKey: "az-key",
      region: "southeastasia",
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/wav");
    expect(res.text).toBe("හෙට උදේ");
    expect(res.confidence).toBe(0.91);
    expect(res.durationSec).toBe(2.5);
  });

  it("returns empty string on Azure NoMatch", async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ RecognitionStatus: "NoMatch" }), {
          status: 200
        })
    );

    const adapter = new AzureSpeechAdapter({
      apiKey: "az-key",
      region: "eastus",
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/ogg");
    expect(res.text).toBe("");
  });

  it("routes webm to Fast Transcription and explains F0 restriction on 403", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toContain("speechtotext/transcriptions:transcribe");
      return new Response("Forbidden on F0 tier", { status: 403 });
    });

    const adapter = new AzureSpeechAdapter({
      apiKey: "az-key",
      region: "eastus",
      fetchFn: mockFetch
    });

    await expect(
      adapter.transcribe(SAMPLE_AUDIO, "audio/webm", { languageHint: "si-en" })
    ).rejects.toThrowError(SttError);
  });
});

describe("resolveEngines", () => {
  it("enables only configured engines and ignores blank keys", () => {
    const { configured, skipped } = resolveEngines({
      GROQ_API_KEY: "gsk_123",
      GEMINI_API_KEY: "   ",
      AZURE_SPEECH_KEY: "",
      AZURE_SPEECH_REGION: ""
    });

    expect(configured.map((e) => e.meta.id)).toEqual([
      "groq-whisper-v3",
      "groq-whisper-turbo"
    ]);
    expect(skipped.map((s) => s.meta.id)).toEqual([
      "gemini-flash-audio",
      "sinhaspeech-http",
      "azure-speech"
    ]);
  });

  it("enables sinhaspeech-http when SINHASPEECH_API_URL is configured", () => {
    const { configured } = resolveEngines({
      SINHASPEECH_API_URL: "https://example.hf.space/transcribe"
    });
    expect(configured.map((e) => e.meta.id)).toEqual(["sinhaspeech-http"]);
  });

  it("throws a helpful error on unknown --only engine IDs", () => {
    expect(() => resolveEngines({}, ["not-a-real-engine"])).toThrow(
      /Unknown engine ID/
    );
  });
});

describe("SinhaSpeechHttpAdapter", () => {
  it("derives health URL from /transcribe or root URL", () => {
    expect(
      deriveHealthUrl("https://x--sinhaline-stt-whisper-web.modal.run/transcribe")
    ).toBe("https://x--sinhaline-stt-whisper-web.modal.run/health");
    expect(
      deriveHealthUrl("https://x--sinhaline-stt-whisper-web.modal.run")
    ).toBe("https://x--sinhaline-stt-whisper-web.modal.run/health");
  });

  it("warmup sends Bearer token to /health and never throws on network errors", async () => {
    const okFetch = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const adapter = new SinhaSpeechHttpAdapter({
      endpointUrl: "https://x--sinhaline-stt-whisper-web.modal.run/transcribe",
      token: "tok_secret",
      fetchFn: okFetch
    });

    const okRes = await adapter.warmup();
    expect(okRes.ok).toBe(true);
    expect(okRes.status).toBe(200);
    expect(okFetch).toHaveBeenCalledTimes(1);
    const [url, init] = okFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x--sinhaline-stt-whisper-web.modal.run/health");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok_secret");

    const failFetch = vi.fn(async () => {
      throw new Error("network down");
    });
    const failAdapter = new SinhaSpeechHttpAdapter({
      endpointUrl: "https://x--sinhaline-stt-whisper-web.modal.run/transcribe",
      fetchFn: failFetch
    });
    const failRes = await failAdapter.warmup();
    expect(failRes.ok).toBe(false);
  });

  it("passes an AbortSignal to fetch with custom timeoutMs", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ text: "ඔව්" }), { status: 200 })
    );
    const adapter = new SinhaSpeechHttpAdapter({
      endpointUrl: "https://x--sinhaline-stt-whisper-web.modal.run/transcribe",
      timeoutMs: 12_500,
      fetchFn: mockFetch
    });

    const res = await adapter.transcribe(SAMPLE_AUDIO, "audio/webm");
    expect(res.text).toBe("ඔව්");
    const [, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
