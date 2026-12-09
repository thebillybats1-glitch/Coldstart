import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SkippedEngine } from "../lib/stt/registry.js";
import type { EngineId } from "../lib/stt/types.js";
import {
  type ClipRunResult,
  type EngineAggregateSummary
} from "./metrics.js";
import { CLIP_CATEGORIES, type GroundTruthClip } from "./schema.js";

export interface BenchmarkRunReport {
  timestampIso: string;
  groundTruthPath: string;
  clipCount: number;
  clips: GroundTruthClip[];
  summaries: EngineAggregateSummary[];
  skippedEngines: Array<{
    id: EngineId;
    name: string;
    reason: string;
  }>;
  results: ClipRunResult[];
}

export function formatPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(4)}`;
}

export function formatTimestampForFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

export function buildSkippedEngineEntries(
  skipped: readonly SkippedEngine[]
): BenchmarkRunReport["skippedEngines"] {
  return skipped.map((entry) => ({
    id: entry.meta.id,
    name: entry.meta.name,
    reason: entry.reason
  }));
}

export function formatTerminalSummary(report: BenchmarkRunReport): string {
  const lines: string[] = [];
  lines.push("");
  lines.push("=== Phase 1 Sinhala STT Benchmark Summary ===");
  lines.push(`Timestamp : ${report.timestampIso}`);
  lines.push(`Dataset   : ${report.groundTruthPath} (${report.clipCount} clips)`);

  if (report.skippedEngines.length > 0) {
    lines.push(
      `Skipped   : ${report.skippedEngines.map((e) => `${e.id} (${e.reason})`).join(", ")}`
    );
  }
  lines.push("");

  if (report.summaries.length === 0) {
    lines.push("No engines ran.");
    return lines.join("\n");
  }

  lines.push("Overall Engine Results:");
  lines.push(
    renderTable(
      [
        "Engine",
        "OK",
        "CER",
        "WER",
        "p50 ms",
        "p90 ms",
        "Paid $/hr",
        "Formats",
        "Tech Gate"
      ],
      report.summaries.map((s) => [
        s.engineId,
        `${s.successCount}/${s.totalClips}`,
        s.successCount > 0 ? formatPct(s.microCer) : "N/A",
        s.successCount > 0 ? formatPct(s.microWer) : "N/A",
        s.successCount > 0 ? String(s.p50LatencyMs) : "N/A",
        s.successCount > 0 ? String(s.p90LatencyMs) : "N/A",
        `$${s.paidRatePerHourUsd.toFixed(3)}`,
        s.formats.map((f) => `${f.format}:${f.successCount}/${f.totalClips}`).join(" "),
        s.autoGatePass ? "PASS (needs Meaning>=4)" : "CHECK"
      ])
    )
  );

  lines.push("");
  lines.push("Category Breakdown (CER / WER):");
  const catHeaders = ["Engine", ...CLIP_CATEGORIES];
  const catRows = report.summaries.map((s) => [
    s.engineId,
    ...CLIP_CATEGORIES.map((cat) => {
      const c = s.categories[cat];
      if (c.totalClips === 0) return "-";
      if (c.successCount === 0) return `ERR (0/${c.totalClips})`;
      return `${formatPct(c.microCer)} / ${formatPct(c.microWer)}`;
    })
  ]);
  lines.push(renderTable(catHeaders, catRows));
  lines.push("");
  lines.push(
    "Next step: Open the generated Markdown report in bench/results/ and score Meaning Preservation (1-5) with a Sinhala speaker."
  );

  return lines.join("\n");
}

export function renderMarkdownReport(report: BenchmarkRunReport): string {
  const lines: string[] = [];
  lines.push("# Phase 1 Sinhala STT Benchmark Report");
  lines.push("");
  lines.push(`- **Timestamp:** ${report.timestampIso}`);
  lines.push(`- **Dataset:** \`${report.groundTruthPath}\` (${report.clipCount} clips)`);
  lines.push(
    `- **Engines Run:** ${report.summaries.map((s) => `\`${s.engineId}\``).join(", ") || "None"}`
  );
  if (report.skippedEngines.length > 0) {
    lines.push(
      `- **Skipped Engines:** ${report.skippedEngines.map((e) => `\`${e.id}\` (${e.reason})`).join(", ")}`
    );
  }
  lines.push("");

  lines.push("## 1. Overall Engine Summary");
  lines.push("");
  lines.push(
    "| Engine | Success | CER (Primary) | WER | p50 (ms) | p90 (ms) | Free Tier | Paid Rate | Run Cost (if paid) | Tech Gate (CER<=20%, p90<=4s) |"
  );
  lines.push("|---|---:|---:|---:|---:|---:|---|---:|---:|---|");
  for (const s of report.summaries) {
    lines.push(
      `| \`${s.engineId}\` | ${s.successCount}/${s.totalClips} (${formatPct(s.reliability)}) | ${s.successCount > 0 ? formatPct(s.microCer) : "N/A"} | ${s.successCount > 0 ? formatPct(s.microWer) : "N/A"} | ${s.successCount > 0 ? s.p50LatencyMs : "N/A"} | ${s.successCount > 0 ? s.p90LatencyMs : "N/A"} | ${s.freeTierLabel} | $${s.paidRatePerHourUsd.toFixed(3)}/hr | ${formatUsd(s.projectedPaidCostUsd)} | ${s.autoGatePass ? "PASS (awaiting Meaning)" : "CHECK"} |`
    );
  }
  lines.push("");

  lines.push("## 2. Category Breakdown (CER / WER)");
  lines.push("");
  lines.push(`| Engine | ${CLIP_CATEGORIES.join(" | ")} |`);
  lines.push(`|---|${CLIP_CATEGORIES.map(() => "---").join("|")}|`);
  for (const s of report.summaries) {
    const cells = CLIP_CATEGORIES.map((cat) => {
      const c = s.categories[cat];
      if (c.totalClips === 0) return "—";
      if (c.successCount === 0) return `Failed (0/${c.totalClips})`;
      return `${formatPct(c.microCer)} / ${formatPct(c.microWer)} (${c.successCount}/${c.totalClips})`;
    });
    lines.push(`| \`${s.engineId}\` | ${cells.join(" | ")} |`);
  }
  lines.push("");

  lines.push("## 3. Format Compatibility");
  lines.push("");
  lines.push("| Engine | Formats Tested |");
  lines.push("|---|---|");
  for (const s of report.summaries) {
    const fmtStr = s.formats
      .map((f) => `\`${f.format}\`: ${f.successCount}/${f.totalClips}`)
      .join(", ");
    lines.push(`| \`${s.engineId}\` | ${fmtStr || "—"} |`);
  }
  lines.push("");

  lines.push("## 4. Side-by-Side Clip Outputs (Human Meaning Scoring)");
  lines.push("");
  lines.push(
    "> Score **Meaning (1–5)**: **5** = exact meaning, **4** = minor spelling diff / clear meaning, **3** = partial / needs edit, **2** = key noun/number/negation lost, **1** = wrong/nonsense."
  );
  lines.push("");

  for (const clip of report.clips) {
    lines.push(`### \`${clip.id}\` (${clip.category})`);
    lines.push(`- **Reference Sinhala:** ${clip.referenceSinhala}`);
    lines.push(`- **Expected Meaning (EN):** ${clip.expectedMeaningEn}`);
    if (clip.notes) {
      lines.push(`- **Notes:** ${clip.notes}`);
    }
    lines.push("");
    lines.push("| Engine | Output | CER | WER | Latency | Meaning (1–5) |");
    lines.push("|---|---|---:|---:|---:|---|");

    const clipResults = report.results.filter((r) => r.clipId === clip.id);
    for (const res of clipResults) {
      if (!res.ok) {
        lines.push(
          `| \`${res.engineId}\` | ❌ ERROR (${escapeMd(res.errorCode ?? "ERR")}): ${escapeMd(res.errorMessage ?? "Unknown error")} | — | — | ${res.latencyMs} ms | \`[ ] / 5\` |`
        );
      } else {
        const transcriptCell = res.transcript
          ? escapeMd(res.transcript)
          : "_(empty transcript)_";
        lines.push(
          `| \`${res.engineId}\` | ${transcriptCell} | ${formatPct(res.cer?.rate ?? 1)} | ${formatPct(res.wer?.rate ?? 1)} | ${res.latencyMs} ms | \`[ ] / 5\` |`
        );
      }
    }
    lines.push("");
  }

  lines.push("## 5. Phase 1 Go / No-Go Gate Rubric");
  lines.push("");
  lines.push("- **Green (Go):** Best engine achieves **Meaning >= 4.0 / 5**, **CER <= 20%**, and **`p90` latency <= 4,000 ms**.");
  lines.push("- **Yellow (Go with Guardrails):** Best engine achieves **Meaning 3.0 – 3.9 / 5**.");
  lines.push("- **Red (Architecture Pivot):** All traditional STT engines score **Meaning < 3.0 / 5** → test direct multimodal audio-to-translation before building Phase 2.");
  lines.push("");

  return lines.join("\n");
}

export async function writeReports(
  report: BenchmarkRunReport,
  resultsDir: string,
  stamp = formatTimestampForFilename(new Date(report.timestampIso))
): Promise<{ markdownPath: string; jsonPath: string }> {
  await mkdir(resultsDir, { recursive: true });
  const markdownPath = path.join(resultsDir, `${stamp}.md`);
  const jsonPath = path.join(resultsDir, `${stamp}.json`);

  await writeFile(markdownPath, renderMarkdownReport(report), "utf8");
  await writeFile(jsonPath, JSON.stringify(report, null, 2), "utf8");

  return { markdownPath, jsonPath };
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function renderTable(headers: readonly string[], rows: readonly string[][]): string {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length))
  );
  const formatRow = (cells: readonly string[]) =>
    cells.map((cell, i) => cell.padEnd(widths[i]!)).join(" | ");
  const separator = widths.map((w) => "-".repeat(w)).join("-|-");

  return [
    formatRow(headers),
    separator,
    ...rows.map((row) => formatRow(row))
  ].join("\n");
}
