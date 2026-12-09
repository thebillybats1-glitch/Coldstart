import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { resolveEngines } from "../lib/stt/registry.js";
import { SttError } from "../lib/stt/types.js";
import {
  aggregateEngineResults,
  computeCer,
  computeWer,
  estimateDurationFromBytes,
  projectCostUsd,
  type ClipRunResult
} from "./metrics.js";
import {
  buildSkippedEngineEntries,
  formatPct,
  formatTerminalSummary,
  formatUsd,
  writeReports,
  type BenchmarkRunReport
} from "./report.js";
import {
  CLIP_CATEGORIES,
  loadGroundTruth,
  type ClipCategory,
  type ValidatedClip
} from "./schema.js";

export interface CliOptions {
  dryRun: boolean;
  help: boolean;
  only: string[];
  limit?: number;
  category?: ClipCategory;
  groundTruthPath: string;
  resultsDir: string;
  delayMs?: number;
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  const opts: CliOptions = {
    dryRun: false,
    help: false,
    only: [],
    groundTruthPath: "bench/ground_truth.json",
    resultsDir: "bench/results"
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--only") {
      const next = argv[++i];
      if (!next) throw new Error("--only requires an engine ID (or comma-separated list)");
      opts.only.push(
        ...next
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else if (arg.startsWith("--only=")) {
      const val = arg.slice("--only=".length);
      opts.only.push(
        ...val
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else if (arg === "--limit") {
      const next = argv[++i];
      const n = Number(next);
      if (!next || !Number.isInteger(n) || n <= 0) {
        throw new Error("--limit requires a positive integer");
      }
      opts.limit = n;
    } else if (arg.startsWith("--limit=")) {
      const n = Number(arg.slice("--limit=".length));
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error("--limit requires a positive integer");
      }
      opts.limit = n;
    } else if (arg === "--category") {
      const next = argv[++i];
      if (!next || !(CLIP_CATEGORIES as readonly string[]).includes(next)) {
        throw new Error(
          `--category must be one of: ${CLIP_CATEGORIES.join(", ")}`
        );
      }
      opts.category = next as ClipCategory;
    } else if (arg === "--ground-truth") {
      const next = argv[++i];
      if (!next) throw new Error("--ground-truth requires a file path");
      opts.groundTruthPath = next;
    } else if (arg === "--results-dir") {
      const next = argv[++i];
      if (!next) throw new Error("--results-dir requires a directory path");
      opts.resultsDir = next;
    } else if (arg === "--delay-ms") {
      const next = argv[++i];
      const ms = Number(next);
      if (next === undefined || !Number.isFinite(ms) || ms < 0) {
        throw new Error("--delay-ms requires a non-negative number");
      }
      opts.delayMs = ms;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}. Run with --help for usage.`);
    }
  }

  return opts;
}

export function getHelpText(): string {
  return [
    "Phase 1 Sinhala Speech Recognition Test Bench",
    "",
    "Usage:",
    "  npm run bench -- [options]",
    "",
    "Options:",
    "  --dry-run               Validate ground_truth.json, check audio files, and estimate cost without calling APIs",
    "  --only <ids>            Run only specific engine IDs (comma-separated or repeatable):",
    "                          groq-whisper-v3, groq-whisper-turbo, gemini-flash-audio, azure-speech",
    "  --limit <n>             Run only the first N clips",
    "  --category <name>       Filter clips by category (slow_clear, fast_casual, singlish_mixed, noisy, short_numbers_names)",
    "  --ground-truth <path>   Path to ground truth JSON (default: bench/ground_truth.json)",
    "  --delay-ms <ms>         Override inter-request delay in milliseconds",
    "  -h, --help              Show this help message"
  ].join("\n");
}

function loadEnvFiles(): void {
  dotenv.config({ path: path.resolve(".env.local") });
  dotenv.config({ path: path.resolve(".env") });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runDryCheck(
  clips: readonly ValidatedClip[],
  loadedInfo: Awaited<ReturnType<typeof loadGroundTruth>>,
  options: CliOptions
): Promise<number> {
  const { configured, skipped } = resolveEngines(process.env, options.only);

  console.log("=== Phase 1 Benchmark Dry Run ===");
  console.log(`Ground truth : ${loadedInfo.jsonPath}`);
  console.log(
    `Clips        : ${clips.length} selected (${loadedInfo.clips.length} total in file)`
  );
  console.log(
    `Engines ready: ${configured.map((e) => e.meta.id).join(", ") || "None"}`
  );
  if (skipped.length > 0) {
    console.log(
      `Skipped      : ${skipped.map((s) => `${s.meta.id} (${s.reason})`).join(", ")}`
    );
  }
  console.log("");

  const totalEstSec = clips.reduce(
    (sum, c) => sum + estimateDurationFromBytes(c.sizeBytes, c.format),
    0
  );
  console.log(
    `Estimated audio duration (from file sizes): ${totalEstSec.toFixed(1)}s (~${(totalEstSec / 60).toFixed(2)} min)`
  );

  for (const engine of configured) {
    const paidEst = projectCostUsd(totalEstSec, engine.meta.paidRatePerHourUsd);
    console.log(
      `  - ${engine.meta.id}: ${engine.meta.freeTierLabel} | if paid: ${formatUsd(paidEst)}`
    );
  }

  const allWarnings = clips.flatMap((c) => c.warnings);
  if (allWarnings.length > 0) {
    console.log("");
    console.log("Validation warnings/errors:");
    for (const warning of allWarnings) {
      console.log(`  ! ${warning}`);
    }
  }

  const missingInSelection = clips.filter((c) => !c.exists || c.sizeBytes === 0);
  if (missingInSelection.length > 0) {
    console.error(
      `\nDry run failed: ${missingInSelection.length} clip(s) missing or empty.`
    );
    return 1;
  }

  console.log("\nDry run passed! All selected clips exist and are ready.");
  return 0;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  let options: CliOptions;
  try {
    options = parseCliArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  if (options.help) {
    console.log(getHelpText());
    return 0;
  }

  loadEnvFiles();

  let loaded: Awaited<ReturnType<typeof loadGroundTruth>>;
  try {
    loaded = await loadGroundTruth(options.groundTruthPath);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  let selectedClips = loaded.clips;
  if (options.category) {
    selectedClips = selectedClips.filter(
      (item) => item.clip.category === options.category
    );
  }
  if (options.limit !== undefined) {
    selectedClips = selectedClips.slice(0, options.limit);
  }

  if (selectedClips.length === 0) {
    console.error("No clips matched the selected filters.");
    return 1;
  }

  if (options.dryRun) {
    return runDryCheck(selectedClips, loaded, options);
  }

  const missing = selectedClips.filter((c) => !c.exists || c.sizeBytes === 0);
  if (missing.length > 0) {
    console.error(
      `Cannot run benchmark: ${missing.length} clip(s) missing or empty:\n` +
        missing.map((m) => `  - ${m.clip.file}`).join("\n")
    );
    return 1;
  }

  const { configured, skipped } = resolveEngines(process.env, options.only);
  if (configured.length === 0) {
    console.error(
      "No speech engines are configured. Copy .env.example to .env.local and add at least one API key (GROQ_API_KEY, GEMINI_API_KEY, or AZURE_SPEECH_KEY + AZURE_SPEECH_REGION)."
    );
    return 1;
  }

  console.log(
    `Running ${configured.length} engine(s) across ${selectedClips.length} clip(s)...`
  );

  // Preload audio buffers once so every engine benchmarks identical bytes
  const audioCache = new Map<string, Uint8Array>();
  for (const item of selectedClips) {
    const buf = await readFile(item.resolvedPath);
    audioCache.set(item.clip.id, new Uint8Array(buf));
  }

  const allResults: ClipRunResult[] = [];
  const summaries = [];

  for (const engine of configured) {
    console.log(`\n▶ Engine: ${engine.meta.name} (${engine.meta.id})`);
    const engineResults: ClipRunResult[] = [];
    const delayMs = options.delayMs ?? engine.meta.defaultDelayMs;

    for (let idx = 0; idx < selectedClips.length; idx++) {
      const item = selectedClips[idx]!;
      const audio = audioCache.get(item.clip.id)!;
      const languageHint =
        item.clip.category === "singlish_mixed" ? "si-en" : "si";

      const started = performance.now();
      try {
        const res = await engine.adapter.transcribe(audio, item.mimeType, {
          languageHint,
          filename: path.basename(item.resolvedPath)
        });

        const durationSec =
          res.durationSec ??
          estimateDurationFromBytes(item.sizeBytes, item.format);
        const cer = computeCer(item.clip.referenceSinhala, res.text);
        const wer = computeWer(item.clip.referenceSinhala, res.text);

        const record: ClipRunResult = {
          clipId: item.clip.id,
          category: item.clip.category,
          format: item.format,
          sizeBytes: item.sizeBytes,
          referenceSinhala: item.clip.referenceSinhala,
          expectedMeaningEn: item.clip.expectedMeaningEn,
          notes: item.clip.notes,
          engineId: engine.meta.id,
          ok: true,
          transcript: res.text,
          confidence: res.confidence,
          latencyMs: res.latencyMs,
          durationSec,
          cer,
          wer
        };

        engineResults.push(record);
        allResults.push(record);

        console.log(
          `  [${idx + 1}/${selectedClips.length}] ${item.clip.id} (${item.format}) -> CER ${formatPct(cer.rate)}, WER ${formatPct(wer.rate)}, ${res.latencyMs}ms`
        );
      } catch (error) {
        const latencyMs = Math.round(performance.now() - started);
        const errorCode =
          error instanceof SttError ? error.code : "UNEXPECTED_ERROR";
        const errorMessage =
          error instanceof Error ? error.message : String(error);

        const record: ClipRunResult = {
          clipId: item.clip.id,
          category: item.clip.category,
          format: item.format,
          sizeBytes: item.sizeBytes,
          referenceSinhala: item.clip.referenceSinhala,
          expectedMeaningEn: item.clip.expectedMeaningEn,
          notes: item.clip.notes,
          engineId: engine.meta.id,
          ok: false,
          latencyMs,
          durationSec: estimateDurationFromBytes(item.sizeBytes, item.format),
          errorCode,
          errorMessage
        };

        engineResults.push(record);
        allResults.push(record);
        console.log(
          `  [${idx + 1}/${selectedClips.length}] ${item.clip.id} -> ERROR (${errorCode}): ${errorMessage}`
        );
      }

      if (delayMs > 0 && idx < selectedClips.length - 1) {
        await sleep(delayMs);
      }
    }

    summaries.push(
      aggregateEngineResults({
        engineId: engine.meta.id,
        engineName: engine.meta.name,
        freeTierLabel: engine.meta.freeTierLabel,
        paidRatePerHourUsd: engine.meta.paidRatePerHourUsd,
        results: engineResults
      })
    );
  }

  const report: BenchmarkRunReport = {
    timestampIso: new Date().toISOString(),
    groundTruthPath: loaded.jsonPath,
    clipCount: selectedClips.length,
    clips: selectedClips.map((c) => c.clip),
    summaries,
    skippedEngines: buildSkippedEngineEntries(skipped),
    results: allResults
  };

  console.log(formatTerminalSummary(report));
  const { markdownPath, jsonPath } = await writeReports(
    report,
    path.resolve(options.resultsDir)
  );
  console.log(`\nSaved Markdown report: ${markdownPath}`);
  console.log(`Saved JSON report    : ${jsonPath}`);

  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(err);
      process.exitCode = 1;
    }
  );
}
