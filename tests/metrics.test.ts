import { describe, expect, it } from "vitest";
import {
  aggregateEngineResults,
  computeCer,
  computePercentile,
  computeWer,
  normalizeText,
  type ClipRunResult
} from "../bench/metrics.js";

describe("normalizeText", () => {
  it("normalizes decomposed Sinhala Unicode sequences to NFC", () => {
    // ක + ෙ + ා (NFD-like split vowel sign) should match කො (NFC)
    const splitVowel = "ක\u0DD9\u0DCF";
    const composedVowel = "ක\u0DDC";
    expect(normalizeText(splitVowel)).toBe(normalizeText(composedVowel));
  });

  it("preserves Sinhala ZWJ (U+200D) in rakaransaya and yansaya conjuncts", () => {
    const text = "ශ්‍රී ලංකාවේ ක්‍රමය";
    const normalized = normalizeText(text);
    expect(normalized).toContain("\u200D");
    expect(normalized).toBe("ශ්‍රී ලංකාවේ ක්‍රමය");
  });

  it("lowercases Latin Singlish words, strips punctuation, and collapses whitespace", () => {
    const input = "  මගේ   Bus එක, miss වුණා?!  ";
    expect(normalizeText(input)).toBe("මගේ bus එක miss වුණා");
  });
});

describe("computeWer and computeCer", () => {
  it("returns 0 for identical normalized text", () => {
    const ref = "ඔයා හෙට උදේ කීයටද එන්නේ?";
    const hyp = "ඔයා හෙට උදේ කීයටද එන්නේ";
    expect(computeWer(ref, hyp).rate).toBe(0);
    expect(computeCer(ref, hyp).rate).toBe(0);
  });

  it("shows why CER is primary when spoken Sinhala splits a suffix space", () => {
    const ref = "මට පොතක් දෙන්න";
    const hyp = "මට පොත ක් දෙන්න";

    const wer = computeWer(ref, hyp);
    const cer = computeCer(ref, hyp);

    // 1 substitution + 1 insertion out of 3 reference words => 66.7% WER
    expect(wer.rate).toBeCloseTo(2 / 3, 5);
    // Only 1 inserted space character across 14 characters => ~7.1% CER
    expect(cer.distance).toBe(1);
    expect(cer.rate).toBeLessThan(0.1);
  });

  it("handles empty reference and hypothesis edge cases", () => {
    expect(computeWer("", "").rate).toBe(0);
    expect(computeCer("", "").rate).toBe(0);
    expect(computeWer("", "හලෝ").rate).toBe(1);
    expect(computeCer("", "හලෝ").rate).toBe(1);
    expect(computeWer("ඔව්", "").rate).toBe(1);
  });

  it("computes exact substitution, insertion, and deletion counts", () => {
    const wer = computeWer("one two three", "one four");
    expect(wer.substitutions).toBe(1);
    expect(wer.deletions).toBe(1);
    expect(wer.insertions).toBe(0);
    expect(wer.distance).toBe(2);
    expect(wer.rate).toBeCloseTo(2 / 3, 5);
  });
});

describe("computePercentile and aggregation", () => {
  it("computes p50 and p90 latencies accurately", () => {
    const latencies = [100, 200, 300, 400, 1000];
    expect(computePercentile(latencies, 50)).toBe(300);
    expect(computePercentile(latencies, 90)).toBeCloseTo(760, 5);
    expect(computePercentile([], 50)).toBe(0);
  });

  it("aggregates micro-averaged CER/WER, formats, and category breakdowns", () => {
    const results: ClipRunResult[] = [
      {
        clipId: "c1",
        category: "slow_clear",
        format: "webm",
        sizeBytes: 15000,
        referenceSinhala: "ඔව් හරි",
        expectedMeaningEn: "Yes okay",
        engineId: "groq-whisper-v3",
        ok: true,
        transcript: "ඔව් හරි",
        latencyMs: 500,
        durationSec: 5,
        cer: computeCer("ඔව් හරි", "ඔව් හරි"),
        wer: computeWer("ඔව් හරි", "ඔව් හරි")
      },
      {
        clipId: "c2",
        category: "singlish_mixed",
        format: "m4a",
        sizeBytes: 18000,
        referenceSinhala: "bus එක late",
        expectedMeaningEn: "The bus is late",
        engineId: "groq-whisper-v3",
        ok: true,
        transcript: "bus එක late",
        latencyMs: 1200,
        durationSec: 6,
        cer: computeCer("bus එක late", "bus එක late"),
        wer: computeWer("bus එක late", "bus එක late")
      }
    ];

    const summary = aggregateEngineResults({
      engineId: "groq-whisper-v3",
      engineName: "Groq Whisper Large v3",
      freeTierLabel: "$0",
      paidRatePerHourUsd: 0.111,
      results
    });

    expect(summary.successCount).toBe(2);
    expect(summary.reliability).toBe(1);
    expect(summary.microCer).toBe(0);
    expect(summary.microWer).toBe(0);
    expect(summary.autoGatePass).toBe(true);
    expect(summary.formats).toHaveLength(2);
    expect(summary.categories.slow_clear.totalClips).toBe(1);
    expect(summary.categories.singlish_mixed.totalClips).toBe(1);
    expect(summary.categories.noisy.totalClips).toBe(0);
  });
});
