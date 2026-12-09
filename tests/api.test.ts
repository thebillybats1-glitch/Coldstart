import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
  handleHealth,
  handleToSinhala,
  handleTranscribe,
  handleTranslateAndSuggest
} from "../lib/api/handlers.js";
import { RateLimiter } from "../lib/api/security.js";

function createMockReq(opts: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: Uint8Array | string | Record<string, unknown>;
}): IncomingMessage {
  const emitter = new EventEmitter() as IncomingMessage & { body?: unknown };
  emitter.method = opts.method;
  emitter.url = opts.url;
  emitter.headers = Object.fromEntries(
    Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  emitter.socket = { remoteAddress: "127.0.0.1" } as IncomingMessage["socket"];
  if (opts.body !== undefined) {
    emitter.body = opts.body;
  }
  return emitter;
}

function createMockRes() {
  const headers = new Map<string, string>();
  let rawBody = "";

  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), String(value));
    },
    end(chunk?: string | Buffer) {
      if (chunk) rawBody += chunk.toString();
    }
  } as unknown as ServerResponse;

  return {
    res,
    headers,
    json: () => JSON.parse(rawBody) as Record<string, unknown>
  };
}

describe("API handlers", () => {
  it("GET /api/health reports available STT engines and LLM provider", async () => {
    const req = createMockReq({ method: "GET", url: "/api/health" });
    const mock = createMockRes();

    await handleHealth(req, mock.res, {
      env: {
        GEMINI_API_KEY: "AQ.k1,AQ.k2",
        GEMINI_MODEL: "gemini-3.5-flash-lite",
        APP_ACCESS_CODE: "secret123"
      }
    });

    expect(mock.res.statusCode).toBe(200);
    expect(mock.json()).toEqual({
      ok: true,
      availableEngines: ["gemini-flash-audio"],
      defaultEngine: "gemini-flash-audio",
      llmProvider: "gemini",
      llmModel: "gemini-3.5-flash-lite",
      accessCodeRequired: true
    });
  });

  it("POST /api/transcribe enforces APP_ACCESS_CODE and 4 MB limit", async () => {
    const badAuthReq = createMockReq({
      method: "POST",
      url: "/api/transcribe",
      headers: { "content-type": "audio/webm" },
      body: new Uint8Array([1, 2, 3])
    });
    const badAuthRes = createMockRes();

    await handleTranscribe(badAuthReq, badAuthRes.res, {
      env: { GEMINI_API_KEY: "AQ.k1", APP_ACCESS_CODE: "pass123" },
      rateLimiter: new RateLimiter(60, 60_000)
    });
    expect(badAuthRes.res.statusCode).toBe(401);

    const tooBig = new Uint8Array(4 * 1024 * 1024 + 10);
    const bigReq = createMockReq({
      method: "POST",
      url: "/api/transcribe",
      headers: { "content-type": "audio/webm", "x-app-code": "pass123" },
      body: tooBig
    });
    const bigRes = createMockRes();

    await handleTranscribe(bigReq, bigRes.res, {
      env: { GEMINI_API_KEY: "AQ.k1", APP_ACCESS_CODE: "pass123" },
      rateLimiter: new RateLimiter(60, 60_000)
    });
    expect(bigRes.res.statusCode).toBe(413);
  });

  it("POST /api/transcribe succeeds with mocked Gemini fetch and enforces rate limit", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "ඔව් හරි" }] } }]
        }),
        { status: 200 }
      )
    );

    const limiter = new RateLimiter(1, 60_000);

    const req1 = createMockReq({
      method: "POST",
      url: "/api/transcribe?engine=gemini-flash-audio",
      headers: { "content-type": "audio/webm;codecs=opus" },
      body: new Uint8Array([10, 20, 30])
    });
    const res1 = createMockRes();

    await handleTranscribe(req1, res1.res, {
      env: { GEMINI_API_KEY: "AQ.k1" },
      fetchFn: mockFetch,
      rateLimiter: limiter
    });

    expect(res1.res.statusCode).toBe(200);
    expect(res1.json()).toMatchObject({
      text: "ඔව් හරි",
      engine: "gemini-flash-audio"
    });

    const req2 = createMockReq({
      method: "POST",
      url: "/api/transcribe",
      headers: { "content-type": "audio/webm" },
      body: new Uint8Array([10, 20, 30])
    });
    const res2 = createMockRes();

    await handleTranscribe(req2, res2.res, {
      env: { GEMINI_API_KEY: "AQ.k1" },
      fetchFn: mockFetch,
      rateLimiter: limiter
    });
    expect(res2.res.statusCode).toBe(429);
  });

  it("POST /api/translate-and-suggest and /api/to-sinhala return Zod-validated JSON", async () => {
    const translateFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      englishText: "How much to go to Kollupitiya?",
                      isUncertain: false,
                      suggestedReplies: [
                        {
                          english: "Okay, let's go.",
                          sinhala: "හරි, යමු.",
                          singlish: "hari, yamu",
                          tone: "casual"
                        },
                        {
                          english: "Can you make it 500 rupees?",
                          sinhala: "රුපියල් පන්සීයකට යන්න පුළුවන්ද?",
                          singlish: "rupiyal panseeyakata yanna puluwanda?",
                          tone: "polite"
                        }
                      ]
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200 }
      )
    );

    const req1 = createMockReq({
      method: "POST",
      url: "/api/translate-and-suggest",
      body: { sinhalaText: "කොල්ලුපිටියට කීයද?", history: [] }
    });
    const res1 = createMockRes();

    await handleTranslateAndSuggest(req1, res1.res, {
      env: { GEMINI_API_KEY: "AQ.k1" },
      fetchFn: translateFetch,
      rateLimiter: new RateLimiter(60, 60_000)
    });
    expect(res1.res.statusCode).toBe(200);
    expect(res1.json().englishText).toBe("How much to go to Kollupitiya?");

    const toSiFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      sinhalaText: "කරුණාකරලා මෙතනින් නවත්තන්න.",
                      singlishText: "karunaakaralaa methanin nawaththanna.",
                      register: "polite"
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200 }
      )
    );

    const req2 = createMockReq({
      method: "POST",
      url: "/api/to-sinhala",
      body: { englishText: "Please stop here.", register: "polite", history: [] }
    });
    const res2 = createMockRes();

    await handleToSinhala(req2, res2.res, {
      env: { GEMINI_API_KEY: "AQ.k1" },
      fetchFn: toSiFetch,
      rateLimiter: new RateLimiter(60, 60_000)
    });
    expect(res2.res.statusCode).toBe(200);
    expect(res2.json()).toEqual({
      sinhalaText: "කරුණාකරලා මෙතනින් නවත්තන්න.",
      singlishText: "karunaakaralaa methanin nawaththanna.",
      register: "polite"
    });
  });
});
