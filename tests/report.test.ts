import { describe, expect, it } from "vitest";
import { aggregateEngineResults, computeCer, computeWer, type ClipRunResult } from "../bench/metrics.js";
import {
  formatTerminalSummary,
  renderMarkdownReport,
  type BenchmarkRunReport
} from "../bench/report.js";

describe("benchmark reporting", () => {
  const results: ClipRunResult[] = [
    {
      clipId: "01_slow_clear_01",
      category: "slow_clear",
      format: "webm",
      sizeBytes: 12000,
      referenceSinhala: "ඔයා හෙට උදේ කීයටද එන්නේ",
      expectedMeaningEn: "What time are you coming tomorrow morning?",
      engineId: "groq-whisper-v3",
      ok: true,
      transcript: "ඔයා හෙට උදේ කීයටද එන්නේ",
      latencyMs: 650,
      durationSec: 4,
      cer: computeCer("ඔයා හෙට උදේ කීයටද එන්නේ", "ඔයා හෙට උදේ කීයටද එන්නේ"),
      wer: computeWer("ඔයා හෙට උදේ කීයටද එන්නේ", "ඔයා හෙට උදේ කීයටද එන්නේ")
    },
    {
      clipId: "03_singlish_mixed_01",
      category: "singlish_mixed",
      format: "m4a",
      sizeBytes: 9000,
      referenceSinhala: "මගේ bus එක miss වුණා",
      expectedMeaningEn: "I missed my bus",
      engineId: "groq-whisper-v3",
      ok: false,
      latencyMs: 320,
      durationSec: 3,
      errorCode: "UNSUPPORTED_FORMAT",
      errorMessage: "Mock error"
    }
  ];

  const report: BenchmarkRunReport = {
    timestampIso: "2026-12-09T14:30:00.000Z",
    groundTruthPath: "bench/ground_truth.json",
    clipCount: 2,
    clips: [
      {
        id: "01_slow_clear_01",
        file: "clips/01_slow_clear_01.webm",
        category: "slow_clear",
        referenceSinhala: "ඔයා හෙට උදේ කීයටද එන්නේ",
        expectedMeaningEn: "What time are you coming tomorrow morning?"
      },
      {
        id: "03_singlish_mixed_01",
        file: "clips/03_singlish_mixed_01.m4a",
        category: "singlish_mixed",
        referenceSinhala: "මගේ bus එක miss වුණා",
        expectedMeaningEn: "I missed my bus"
      }
    ],
    summaries: [
      aggregateEngineResults({
        engineId: "groq-whisper-v3",
        engineName: "Groq Whisper Large v3",
        freeTierLabel: "$0",
        paidRatePerHourUsd: 0.111,
        results
      })
    ],
    skippedEngines: [
      {
        id: "azure-speech",
        name: "Azure AI Speech (si-LK)",
        reason: "Missing AZURE_SPEECH_KEY, AZURE_SPEECH_REGION"
      }
    ],
    results
  };

  it("renders Markdown report with Sinhala script, all 5 categories, and Meaning rating boxes", () => {
    const md = renderMarkdownReport(report);
    expect(md).toContain("ඔයා හෙට උදේ කීයටද එන්නේ");
    expect(md).toContain("singlish_mixed");
    expect(md).toContain("short_numbers_names");
    expect(md).toContain("`[ ] / 5`");
    expect(md).toContain("UNSUPPORTED_FORMAT");
  });

  it("renders terminal summary table cleanly", () => {
    const term = formatTerminalSummary(report);
    expect(term).toContain("groq-whisper-v3");
    expect(term).toContain("1/2");
    expect(term).toContain("azure-speech");
  });
});
