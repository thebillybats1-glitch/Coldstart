import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  GroundTruthDatasetSchema,
  type ClipCategory,
  type GroundTruthClip
} from "./schema.js";

const HF_DATASETS_SERVER = "https://datasets-server.huggingface.co";

const DEFAULT_CANDIDATES = [
  "SinhaSpeech/sinhala-asr-data",
  "SPEAK-ASR/openslr-sinhala-asr-preprocessed",
  "google/fleurs"
] as const;

const SAMPLE_OFFSETS = [0, 500, 2000, 5000] as const;
const PAGE_LENGTH = 15;

interface FetchOptions {
  count: number;
  outDir: string;
  dataset?: string;
}

interface HfSplitEntry {
  dataset: string;
  config: string;
  split: string;
}

interface HfSplitsResponse {
  splits?: HfSplitEntry[];
}

interface HfAudioAsset {
  src?: string;
  type?: string;
}

interface HfRowWrapper {
  row_idx?: number;
  row?: Record<string, unknown>;
}

interface HfRowsResponse {
  rows?: HfRowWrapper[];
}

type AudioPayload =
  | { kind: "base64"; base64: string }
  | { kind: "url"; src: string; type?: string };

interface CandidateSample {
  dataset: string;
  config: string;
  split: string;
  sourceDataset: string;
  transcript: string;
  audio: AudioPayload;
  category: ClipCategory;
}

export function parseFetchArgs(argv: readonly string[]): FetchOptions {
  const opts: FetchOptions = {
    count: 15,
    outDir: "bench"
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--count") {
      const next = argv[++i];
      const n = Number(next);
      if (!next || !Number.isInteger(n) || n <= 0) {
        throw new Error("--count requires a positive integer");
      }
      opts.count = n;
    } else if (arg.startsWith("--count=")) {
      const n = Number(arg.slice("--count=".length));
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error("--count requires a positive integer");
      }
      opts.count = n;
    } else if (arg === "--out-dir") {
      const next = argv[++i];
      if (!next) throw new Error("--out-dir requires a directory path");
      opts.outDir = next;
    } else if (arg === "--dataset") {
      const next = argv[++i];
      if (!next) throw new Error("--dataset requires a Hugging Face dataset id");
      opts.dataset = next;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Fetch sample Sinhala ASR clips from Hugging Face Datasets Server",
          "",
          "Usage:",
          "  npm run bench:fetch-samples -- [--count 15] [--out-dir bench] [--dataset <hf-id>]"
        ].join("\n")
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

function pickBestSplit(
  dataset: string,
  splits: readonly HfSplitEntry[]
): HfSplitEntry | undefined {
  if (splits.length === 0) return undefined;

  if (dataset === "google/fleurs") {
    const siLkTest = splits.find(
      (s) => s.config === "si_lk" && s.split === "test"
    );
    if (siLkTest) return siLkTest;
    const siLkAny = splits.find((s) => s.config === "si_lk");
    if (siLkAny) return siLkAny;
  }

  const configPreference = [
    "stratified_v7",
    "stratified_v6",
    "stratified_v5",
    "default"
  ];
  const splitPreference = ["test", "validation", "val", "train"];

  const scored = splits.map((entry) => {
    const cfgLower = entry.config.toLowerCase();
    const splLower = entry.split.toLowerCase();
    let score = 0;

    for (let i = 0; i < configPreference.length; i++) {
      if (cfgLower.includes(configPreference[i]!)) {
        score += (configPreference.length - i) * 100;
        break;
      }
    }
    const splitIdx = splitPreference.indexOf(splLower);
    if (splitIdx >= 0) {
      score += (splitPreference.length - splitIdx) * 10;
    }
    return { entry, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.entry;
}

function extractTranscript(row: Record<string, unknown>): string {
  const candidates = [
    row.text,
    row.transcription,
    row.raw_transcription,
    row.sentence
  ];
  for (const val of candidates) {
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return "";
}

function extractAudioInfo(row: Record<string, unknown>): AudioPayload | undefined {
  const audioField = row.audio;
  if (typeof audioField === "string" && audioField.trim().length > 0) {
    return { kind: "base64", base64: audioField.trim() };
  }
  if (Array.isArray(audioField)) {
    const first = audioField[0] as HfAudioAsset | undefined;
    if (first && typeof first.src === "string" && first.src.length > 0) {
      return { kind: "url", src: first.src, type: first.type };
    }
  } else if (audioField && typeof audioField === "object") {
    const obj = audioField as HfAudioAsset;
    if (typeof obj.src === "string" && obj.src.length > 0) {
      return { kind: "url", src: obj.src, type: obj.type };
    }
  }
  return undefined;
}

function detectExtensionFromBytes(bytes: Uint8Array): string {
  if (bytes.length >= 4) {
    // RIFF....WAVE
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46
    ) {
      return "wav";
    }
    // fLaC
    if (
      bytes[0] === 0x66 &&
      bytes[1] === 0x4c &&
      bytes[2] === 0x61 &&
      bytes[3] === 0x43
    ) {
      return "flac";
    }
    // OggS
    if (
      bytes[0] === 0x4f &&
      bytes[1] === 0x67 &&
      bytes[2] === 0x67 &&
      bytes[3] === 0x53
    ) {
      return "ogg";
    }
    // ID3 or MP3 frame sync (0xFF 0xFB / 0xFF 0xF3 / 0xFF 0xF2)
    if (
      (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0)
    ) {
      return "mp3";
    }
  }
  return "wav";
}

function classifySample(transcript: string, sourceDataset: string): ClipCategory {
  if (/[A-Za-z]{2,}/.test(transcript)) {
    return "singlish_mixed";
  }
  const wordCount = transcript.split(/\s+/).filter(Boolean).length;
  if (wordCount <= 3 || /\d/.test(transcript)) {
    return "short_numbers_names";
  }
  const srcLower = sourceDataset.toLowerCase();
  if (
    srcLower.includes("youtube") ||
    srcLower.includes("linga") ||
    srcLower.includes("bizbrains")
  ) {
    return "fast_casual";
  }
  return "slow_clear";
}

function selectDiverseSamples(
  pool: readonly CandidateSample[],
  count: number
): CandidateSample[] {
  const bySource = new Map<string, CandidateSample[]>();
  for (const item of pool) {
    const list = bySource.get(item.sourceDataset) ?? [];
    list.push(item);
    bySource.set(item.sourceDataset, list);
  }

  const selected: CandidateSample[] = [];
  const sources = Array.from(bySource.keys());
  let round = 0;

  while (selected.length < count) {
    let addedInRound = false;
    for (const src of sources) {
      const list = bySource.get(src)!;
      if (round < list.length) {
        selected.push(list[round]!);
        addedInRound = true;
        if (selected.length >= count) break;
      }
    }
    if (!addedInRound) break;
    round++;
  }

  return selected;
}

function inferExtensionFromHeaders(
  contentType: string | null,
  audioUrl: string,
  mimeHint?: string
): string {
  const typeStr = (contentType || mimeHint || "").toLowerCase();
  if (typeStr.includes("wav")) return "wav";
  if (typeStr.includes("mpeg") || typeStr.includes("mp3")) return "mp3";
  if (typeStr.includes("flac")) return "flac";
  if (typeStr.includes("ogg") || typeStr.includes("opus")) return "ogg";
  if (typeStr.includes("webm")) return "webm";
  if (typeStr.includes("mp4") || typeStr.includes("m4a")) return "m4a";

  try {
    const pathname = new URL(audioUrl).pathname.toLowerCase();
    const match = pathname.match(/\.([a-z0-9]+)$/);
    const ext = match?.[1];
    if (ext && ["wav", "mp3", "flac", "ogg", "webm", "m4a", "mp4"].includes(ext)) {
      return ext;
    }
  } catch {
    // ignore invalid URL parse
  }

  return "wav";
}

async function fetchDatasetCandidates(
  dataset: string,
  targetCount: number
): Promise<{ splitUsed: HfSplitEntry; candidates: CandidateSample[] }> {
  const splitsUrl = `${HF_DATASETS_SERVER}/splits?dataset=${encodeURIComponent(dataset)}`;
  const splitsRes = await fetch(splitsUrl);
  if (!splitsRes.ok) {
    throw new Error(`HF /splits failed for ${dataset}: HTTP ${splitsRes.status}`);
  }
  const splitsJson = (await splitsRes.json()) as HfSplitsResponse;
  const splitEntry = pickBestSplit(dataset, splitsJson.splits ?? []);
  if (!splitEntry) {
    throw new Error(`No splits returned for ${dataset}`);
  }

  const candidates: CandidateSample[] = [];
  const seenTranscripts = new Set<string>();

  for (const offset of SAMPLE_OFFSETS) {
    const rowsUrl =
      `${HF_DATASETS_SERVER}/rows?dataset=${encodeURIComponent(splitEntry.dataset)}` +
      `&config=${encodeURIComponent(splitEntry.config)}` +
      `&split=${encodeURIComponent(splitEntry.split)}` +
      `&offset=${offset}&length=${PAGE_LENGTH}`;

    const rowsRes = await fetch(rowsUrl);
    if (!rowsRes.ok) {
      if (candidates.length >= targetCount) break;
      if (offset === 0) {
        throw new Error(
          `HF /rows failed for ${splitEntry.dataset} (${splitEntry.config}/${splitEntry.split}): HTTP ${rowsRes.status}`
        );
      }
      continue;
    }

    const rowsJson = (await rowsRes.json()) as HfRowsResponse;
    const rows = rowsJson.rows ?? [];
    if (rows.length === 0) break;

    for (const wrapper of rows) {
      const row = wrapper.row;
      if (!row) continue;
      const transcript = extractTranscript(row);
      if (!transcript || transcript.length < 4 || transcript.length > 180) continue;
      if (!/[\u0D80-\u0DFF]/.test(transcript)) continue;
      if (seenTranscripts.has(transcript)) continue;

      const audio = extractAudioInfo(row);
      if (!audio) continue;

      seenTranscripts.add(transcript);
      const sourceDataset =
        typeof row.source_dataset === "string" && row.source_dataset.trim()
          ? row.source_dataset.trim()
          : splitEntry.dataset.split("/")[1] ?? "public";

      candidates.push({
        dataset: splitEntry.dataset,
        config: splitEntry.config,
        split: splitEntry.split,
        sourceDataset,
        transcript,
        audio,
        category: classifySample(transcript, sourceDataset)
      });
    }

    if (candidates.length >= targetCount * 3) break;
  }

  if (candidates.length === 0) {
    throw new Error(
      `No valid Sinhala audio rows found in ${splitEntry.dataset} (${splitEntry.config}/${splitEntry.split})`
    );
  }

  return { splitUsed: splitEntry, candidates };
}

async function resolveAudioBytes(
  sample: CandidateSample,
  clipId: string
): Promise<{ bytes: Uint8Array; ext: string }> {
  if (sample.audio.kind === "base64") {
    const buf = Buffer.from(sample.audio.base64, "base64");
    const bytes = new Uint8Array(buf);
    if (bytes.byteLength === 0) {
      throw new Error(`Decoded 0-byte audio for ${clipId}`);
    }
    return {
      bytes,
      ext: detectExtensionFromBytes(bytes)
    };
  }

  const audioRes = await fetch(sample.audio.src, { redirect: "follow" });
  if (!audioRes.ok) {
    throw new Error(`Failed downloading audio for ${clipId}: HTTP ${audioRes.status}`);
  }
  const arrayBuf = await audioRes.arrayBuffer();
  if (arrayBuf.byteLength === 0) {
    throw new Error(`Downloaded 0-byte audio for ${clipId}`);
  }
  const bytes = new Uint8Array(arrayBuf);
  const ext = inferExtensionFromHeaders(
    audioRes.headers.get("content-type"),
    sample.audio.src,
    sample.audio.type
  );
  return { bytes, ext };
}

async function main(argv = process.argv.slice(2)): Promise<number> {
  const opts = parseFetchArgs(argv);
  const datasetsToTry = opts.dataset ? [opts.dataset] : [...DEFAULT_CANDIDATES];

  let chosenSplit: HfSplitEntry | undefined;
  let pool: CandidateSample[] = [];
  const errors: string[] = [];

  for (const ds of datasetsToTry) {
    try {
      console.log(`Querying Hugging Face Datasets Server for ${ds}...`);
      const result = await fetchDatasetCandidates(ds, opts.count);
      chosenSplit = result.splitUsed;
      pool = result.candidates;
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(msg);
      console.warn(`  ! ${msg}`);
    }
  }

  if (!chosenSplit || pool.length === 0) {
    console.error("Failed to fetch samples from all dataset candidates:\n" + errors.join("\n"));
    return 1;
  }

  const selected = selectDiverseSamples(pool, opts.count);
  const outRoot = path.resolve(opts.outDir);
  const clipsDir = path.join(outRoot, "clips");
  await mkdir(clipsDir, { recursive: true });

  console.log(
    `Selected ${selected.length} clips from ${chosenSplit.dataset} (config=${chosenSplit.config}, split=${chosenSplit.split}). Saving...`
  );

  const groundTruthEntries: GroundTruthClip[] = [];
  const sourceCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();

  for (let i = 0; i < selected.length; i++) {
    const sample = selected[i]!;
    const idxPad = String(i + 1).padStart(2, "0");
    const clipId = `hf_${idxPad}_${sample.category}`;

    const { bytes, ext } = await resolveAudioBytes(sample, clipId);
    const filename = `${clipId}.${ext}`;
    const filePath = path.join(clipsDir, filename);
    await writeFile(filePath, bytes);

    sourceCounts.set(
      sample.sourceDataset,
      (sourceCounts.get(sample.sourceDataset) ?? 0) + 1
    );
    categoryCounts.set(
      sample.category,
      (categoryCounts.get(sample.category) ?? 0) + 1
    );

    groundTruthEntries.push({
      id: clipId,
      file: `clips/${filename}`,
      category: sample.category,
      speaker: sample.sourceDataset,
      format: ext,
      referenceSinhala: sample.transcript,
      expectedMeaningEn: "(Public ASR clip — verify Sinhala accuracy via CER/WER)",
      notes: `${sample.dataset} (${sample.config}/${sample.split}, source=${sample.sourceDataset})`
    });

    console.log(
      `  [${i + 1}/${selected.length}] ${filename} (${(bytes.byteLength / 1024).toFixed(1)} KB, ${sample.category}, source=${sample.sourceDataset})`
    );
  }

  const validated = GroundTruthDatasetSchema.parse(groundTruthEntries);
  const gtPath = path.join(outRoot, "ground_truth.json");
  await writeFile(gtPath, JSON.stringify(validated, null, 2), "utf8");

  console.log("");
  console.log("=== Sample Fetch Complete ===");
  console.log(`Dataset       : ${chosenSplit.dataset} (${chosenSplit.config}/${chosenSplit.split})`);
  console.log(
    `By source     : ${Array.from(sourceCounts.entries()).map(([k, v]) => `${k}=${v}`).join(", ")}`
  );
  console.log(
    `By category   : ${Array.from(categoryCounts.entries()).map(([k, v]) => `${k}=${v}`).join(", ")}`
  );
  console.log(`Ground truth  : ${gtPath}`);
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
