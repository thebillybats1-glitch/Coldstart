import { describe, expect, it, vi } from "vitest";
import { AnthropicLlmClient } from "../lib/llm/anthropic-llm.js";
import { GeminiLlmClient } from "../lib/llm/gemini-llm.js";
import { buildTranslateAndSuggestPrompts } from "../lib/llm/prompts.js";
import {
  resolveLlmClient,
  stripJsonCodeFences,
  toSinhala,
  translateAndSuggest
} from "../lib/llm/service.js";
import { LlmError } from "../lib/llm/types.js";

describe("LLM prompt builder & helpers", () => {
  it("escapes XML special characters inside untrusted transcript and history", () => {
    const { userPrompt } = buildTranslateAndSuggestPrompts({
      sinhalaText: "මට <script> & 'bus' එක ඕනෙ",
      conversationNote: "Landlord <test>",
      history: [
        {
          speaker: "me",
          sinhalaText: "හරි",
          englishText: "Okay"
        }
      ]
    });

    expect(userPrompt).toContain("&lt;script&gt; &amp; &apos;bus&apos;");
    expect(userPrompt).toContain("&lt;test&gt;");
    expect(userPrompt).toContain("<history>");
    expect(userPrompt).toContain("<transcript>");
  });

  it("instructs translator to preserve separated [SI] and [EN] overlapping speech", () => {
    const { systemPrompt } = buildTranslateAndSuggestPrompts({
      sinhalaText: "[SI] රුපියල් පන්සීයයි\n[EN] Wait, is that with the meter?",
      history: []
    });
    expect(systemPrompt).toContain("OVERLAPPING SPEECH");
    expect(systemPrompt).toContain("[SI]");
    expect(systemPrompt).toContain("[EN]");
  });

  it("strips markdown JSON code fences cleanly", () => {
    expect(stripJsonCodeFences("```json\n{\"a\":1}\n```")).toBe("{\"a\":1}");
  });
});

describe("translateAndSuggest and toSinhala", () => {
  it("retries once when the model returns malformed JSON and succeeds on valid Zod output", async () => {
    let calls = 0;
    const mockClient = {
      provider: "gemini" as const,
      model: "gemini-3.5-flash-lite",
      generateJson: vi.fn(async () => {
        calls++;
        if (calls === 1) {
          return "not valid json {";
        }
        return JSON.stringify({
          englishText: "I missed the bus so I'll be late.",
          isUncertain: false,
          suggestedReplies: [
            {
              english: "No problem, take your time.",
              sinhala: "ප්‍රශ්නයක් නෑ, හිමින් එන්න.",
              singlish: "prashnayak nae, himin enna",
              tone: "polite"
            },
            {
              english: "Okay, let me know when you arrive.",
              sinhala: "හරි, ආවම කියන්න.",
              singlish: "hari, aawama kiyanna",
              tone: "casual"
            }
          ]
        });
      })
    };

    const res = await translateAndSuggest(mockClient, {
      sinhalaText: "මගේ bus එක miss වුණා",
      history: []
    });

    expect(calls).toBe(2);
    expect(res.englishText).toBe("I missed the bus so I'll be late.");
    expect(res.suggestedReplies).toHaveLength(2);
  });

  it("throws VALIDATION_ERROR if both attempts fail schema validation", async () => {
    const badClient = {
      provider: "gemini" as const,
      model: "gemini-3.5-flash-lite",
      generateJson: vi.fn(async () => JSON.stringify({ englishText: "Only 1 field" }))
    };

    await expect(
      translateAndSuggest(badClient, {
        sinhalaText: "හරි",
        history: []
      })
    ).rejects.toMatchObject({
      name: "LlmError",
      code: "VALIDATION_ERROR"
    });
    expect(badClient.generateJson).toHaveBeenCalledTimes(2);
  });

  it("validates toSinhala output and preserves requested register", async () => {
    const okClient = {
      provider: "anthropic" as const,
      model: "claude-sonnet-5-5",
      generateJson: vi.fn(async () =>
        JSON.stringify({
          sinhalaText: "මට පොඩ්ඩක් වතුර එකක් දෙන්න පුළුවන්ද?",
          singlishText: "mata poddak wathura ekak denna puluwanda?",
          register: "polite"
        })
      )
    };

    const res = await toSinhala(okClient, {
      englishText: "Could you give me some water?",
      register: "polite",
      history: []
    });

    expect(res.register).toBe("polite");
    expect(res.sinhalaText).toContain("වතුර");
  });
});

describe("GeminiLlmClient and AnthropicLlmClient", () => {
  it("rotates keys and retries HTTP 503 on GeminiLlmClient", async () => {
    const usedKeys: string[] = [];
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      usedKeys.push(headers["x-goog-api-key"] ?? "");
      if (usedKeys.length === 1) {
        return new Response("High demand", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: "hidden thinking" },
                  { text: '{"sinhalaText":"හරි","singlishText":"hari","register":"casual"}' }
                ]
              }
            }
          ]
        }),
        { status: 200 }
      );
    });

    const client = new GeminiLlmClient({
      apiKeys: ["AQ.k1", "AQ.k2"],
      retryDelayMs: 0,
      fetchFn: mockFetch
    });

    const raw = await client.generateJson("sys", "user");
    expect(usedKeys).toEqual(["AQ.k1", "AQ.k2"]);
    expect(raw).toBe('{"sinhalaText":"හරි","singlishText":"hari","register":"casual"}');
  });

  it("parses Anthropic messages response", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          content: [{ type: "text", text: '{"ok":true}' }]
        }),
        { status: 200 }
      )
    );

    const client = new AnthropicLlmClient({
      apiKey: "sk-ant-test",
      fetchFn: mockFetch
    });
    const out = await client.generateJson("sys", "user");
    expect(out).toBe('{"ok":true}');
  });

  it("resolveLlmClient defaults to Gemini and switches to Anthropic when configured", () => {
    const gem = resolveLlmClient({ GEMINI_API_KEY: "AQ.one,AQ.two" });
    expect(gem?.provider).toBe("gemini");

    const ant = resolveLlmClient({
      GEMINI_API_KEY: "AQ.one",
      LLM_PROVIDER: "anthropic",
      ANTHROPIC_API_KEY: "sk-ant-123"
    });
    expect(ant?.provider).toBe("anthropic");
    expect(LlmError).toBeDefined();
  });
});
