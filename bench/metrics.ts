import type { EngineId } from "../lib/stt/types.js";
import { CLIP_CATEGORIES, type ClipCategory } from "./schema.js";

export interface EditCounts {
  distance: number;
  substitutions: number;
  insertions: number;
  deletions: number;
}

export interface ErrorRateResult extends EditCounts {
  rate: number;
  referenceLength: number;
  hypothesisLength: number;
}

/**
 * Normalizes Sinhala + Singlish text before computing WER/CER:
 * 1. Unicode NFC normalization (joins decomposed Sinhala vowel signs / pillam).
 * 2. Preserves U+200D (ZWJ) so Sinhala rakaransaya/yansaya conjuncts stay intact.
 * 3. Lowercases Latin characters so "Bus" and "bus" match fairly.
 * 4. Strips apostrophes and replaces delimiter punctuation with spaces, then collapses whitespace.
 */
export function normalizeText(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/['‘’]/g, "")
    .replace(/[.,?!;:"()[\]{}–—\-…/|\\෴“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Computes Levenshtein edit distance and operation counts (S, I, D) via dynamic programming.
 */
export function editDistance<T>(
  ref: readonly T[],
  hyp: readonly T[]
): EditCounts {
  const n = ref.length;
  const m = hyp.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0)
  );
  // Operation codes: 0 = match, 1 = sub, 2 = del (from ref), 3 = ins (into hyp)
  const op: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0)
  );

  for (let i = 1; i <= n; i++) {
    dp[i]![0] = i;
    op[i]![0] = 2;
  }
  for (let j = 1; j <= m; j++) {
    dp[0]![j] = j;
    op[0]![j] = 3;
  }

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (ref[i - 1] === hyp[j - 1]) {
        dp[i]![j] = dp[i - 1]![j - 1]!;
        op[i]![j] = 0;
      } else {
        const subCost = dp[i - 1]![j - 1]! + 1;
        const delCost = dp[i - 1]![j]! + 1;
        const insCost = dp[i]![j - 1]! + 1;

        if (subCost <= delCost && subCost <= insCost) {
          dp[i]![j] = subCost;
          op[i]![j] = 1;
        } else if (delCost <= insCost) {
          dp[i]![j] = delCost;
          op[i]![j] = 2;
        } else {
          dp[i]![j] = insCost;
          op[i]![j] = 3;
        }
      }
    }
  }

  let substitutions = 0;
  let insertions = 0;
  let deletions = 0;
  let i = n;
  let j = m;

  while (i > 0 || j > 0) {
    const code = op[i]![j]!;
    if (code === 0) {
      i--;
      j--;
    } else if (code === 1) {
      substitutions++;
      i--;
      j--;
    } else if (code === 2) {
      deletions++;
      i--;
    } else {
      insertions++;
      j--;
    }
  }

  return {
    distance: dp[n]![m]!,
    substitutions,
    insertions,
    deletions
  };
}

export function computeWer(reference: string, hypothesis: string): ErrorRateResult {
  const normRef = normalizeText(reference);
  const normHyp = normalizeText(hypothesis);
  const refWords = normRef ? normRef.split(" ") : [];
  const hypWords = normHyp ? normHyp.split(" ") : [];

  const counts = editDistance(refWords, hypWords);
  const rate =
    refWords.length === 0
      ? hypWords.length === 0
        ? 0
        : 1
      : counts.distance / refWords.length;

  return {
    ...counts,
    rate,
    referenceLength: refWords.length,
    hypothesisLength: hypWords.length
  };
}

export function computeCer(reference: string, hypothesis: string): ErrorRateResult {
  const normRef = normalizeText(reference);
  const normHyp = normalizeText(hypothesis);
  const refChars = Array.from(normRef);
  const hypChars = Array.from(normHyp);

  const counts = editDistance(refChars, hypChars);
  const rate =
    refChars.length === 0
      ? hypChars.length === 0
        ? 0
        : 1
      : counts.distance / refChars.length;

  return {
    ...counts,
    rate,
    referenceLength: refChars.length,
    hypothesisLength: hypChars.length
  };
}

export function computePercentile(
  values: readonly number[],
  percentile: number
): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;
  const clamped = Math.max(0, Math.min(100, percentile));
  const rank = (clamped / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sorted[low]!;
  const weight = rank - low;
  return sorted[low]! * (1 - weight) + sorted[high]! * weight;
}

export function estimateDurationFromBytes(bytes: number, format: string): number {
  if (bytes <= 0) return 0;
  const fmt = format.toLowerCase();
  // Uncompressed WAV ~256 kbps (32 KB/s); compressed mobile opus/aac ~24 kbps (3 KB/s)
  const bytesPerSecond = fmt === "wav" ? 32_000 : 3_000;
  return bytes / bytesPerSecond;
}

export function projectCostUsd(
  durationSec: number,
  paidRatePerHourUsd: number
): number {
  if (durationSec <= 0 || paidRatePerHourUsd <= 0) return 0;
  return (durationSec / 3600) * paidRatePerHourUsd;
}

export interface ClipRunResult {
  clipId: string;
  category: ClipCategory;
  format: string;
  sizeBytes: number;
  referenceSinhala: string;
  expectedMeaningEn: string;
  notes?: string;
  engineId: EngineId;
  ok: boolean;
  transcript?: string;
  confidence?: number;
  latencyMs: number;
  durationSec: number;
  cer?: ErrorRateResult;
  wer?: ErrorRateResult;
  errorCode?: string;
  errorMessage?: string;
}

export interface CategorySummary {
  category: ClipCategory;
  totalClips: number;
  successCount: number;
  microCer: number;
  microWer: number;
  p50LatencyMs: number;
  p90LatencyMs: number;
}

export interface FormatSummary {
  format: string;
  totalClips: number;
  successCount: number;
  reliability: number;
}

export interface EngineAggregateSummary {
  engineId: EngineId;
  engineName: string;
  freeTierLabel: string;
  paidRatePerHourUsd: number;
  totalClips: number;
  successCount: number;
  failedCount: number;
  reliability: number;
  microCer: number;
  meanCer: number;
  microWer: number;
  meanWer: number;
  p50LatencyMs: number;
  p90LatencyMs: number;
  totalAudioSec: number;
  projectedPaidCostUsd: number;
  autoGatePass: boolean;
  categories: Record<ClipCategory, CategorySummary>;
  formats: FormatSummary[];
}

export function aggregateEngineResults(params: {
  engineId: EngineId;
  engineName: string;
  freeTierLabel: string;
  paidRatePerHourUsd: number;
  results: readonly ClipRunResult[];
}): EngineAggregateSummary {
  const { engineId, engineName, freeTierLabel, paidRatePerHourUsd, results } =
    params;

  const totalClips = results.length;
  const succeeded = results.filter((r) => r.ok && r.cer && r.wer);
  const successCount = succeeded.length;
  const failedCount = totalClips - successCount;
  const reliability = totalClips > 0 ? successCount / totalClips : 0;

  const cerDistSum = succeeded.reduce((acc, r) => acc + r.cer!.distance, 0);
  const cerRefSum = succeeded.reduce(
    (acc, r) => acc + r.cer!.referenceLength,
    0
  );
  const microCer =
    successCount === 0
      ? 1
      : cerRefSum === 0
        ? cerDistSum === 0
          ? 0
          : 1
        : cerDistSum / cerRefSum;
  const meanCer =
    successCount === 0
      ? 1
      : succeeded.reduce((acc, r) => acc + r.cer!.rate, 0) / successCount;

  const werDistSum = succeeded.reduce((acc, r) => acc + r.wer!.distance, 0);
  const werRefSum = succeeded.reduce(
    (acc, r) => acc + r.wer!.referenceLength,
    0
  );
  const microWer =
    successCount === 0
      ? 1
      : werRefSum === 0
        ? werDistSum === 0
          ? 0
          : 1
        : werDistSum / werRefSum;
  const meanWer =
    successCount === 0
      ? 1
      : succeeded.reduce((acc, r) => acc + r.wer!.rate, 0) / successCount;

  const latencies = succeeded.map((r) => r.latencyMs);
  const p50LatencyMs = Math.round(computePercentile(latencies, 50));
  const p90LatencyMs = Math.round(computePercentile(latencies, 90));

  const totalAudioSec = results.reduce((acc, r) => acc + r.durationSec, 0);
  const projectedPaidCostUsd = projectCostUsd(totalAudioSec, paidRatePerHourUsd);

  const categories = {} as Record<ClipCategory, CategorySummary>;
  for (const cat of CLIP_CATEGORIES) {
    const catResults = results.filter((r) => r.category === cat);
    const catSuccess = catResults.filter((r) => r.ok && r.cer && r.wer);
    const catCerDist = catSuccess.reduce((acc, r) => acc + r.cer!.distance, 0);
    const catCerRef = catSuccess.reduce(
      (acc, r) => acc + r.cer!.referenceLength,
      0
    );
    const catWerDist = catSuccess.reduce((acc, r) => acc + r.wer!.distance, 0);
    const catWerRef = catSuccess.reduce(
      (acc, r) => acc + r.wer!.referenceLength,
      0
    );
    const catLatencies = catSuccess.map((r) => r.latencyMs);

    categories[cat] = {
      category: cat,
      totalClips: catResults.length,
      successCount: catSuccess.length,
      microCer:
        catSuccess.length === 0
          ? catResults.length === 0
            ? 0
            : 1
          : catCerRef === 0
            ? 0
            : catCerDist / catCerRef,
      microWer:
        catSuccess.length === 0
          ? catResults.length === 0
            ? 0
            : 1
          : catWerRef === 0
            ? 0
            : catWerDist / catWerRef,
      p50LatencyMs: Math.round(computePercentile(catLatencies, 50)),
      p90LatencyMs: Math.round(computePercentile(catLatencies, 90))
    };
  }

  const formatMap = new Map<string, { total: number; ok: number }>();
  for (const item of results) {
    const prev = formatMap.get(item.format) ?? { total: 0, ok: 0 };
    prev.total += 1;
    if (item.ok) prev.ok += 1;
    formatMap.set(item.format, prev);
  }
  const formats: FormatSummary[] = Array.from(formatMap.entries()).map(
    ([format, stats]) => ({
      format,
      totalClips: stats.total,
      successCount: stats.ok,
      reliability: stats.total > 0 ? stats.ok / stats.total : 0
    })
  );

  // Automated technical gate thresholds from TEST_PLAN.md §6 (CER <= 20%, p90 <= 4000ms)
  const autoGatePass =
    successCount > 0 &&
    reliability >= 0.9 &&
    microCer <= 0.2 &&
    p90LatencyMs <= 4000;

  return {
    engineId,
    engineName,
    freeTierLabel,
    paidRatePerHourUsd,
    totalClips,
    successCount,
    failedCount,
    reliability,
    microCer,
    meanCer,
    microWer,
    meanWer,
    p50LatencyMs,
    p90LatencyMs,
    totalAudioSec,
    projectedPaidCostUsd,
    autoGatePass,
    categories,
    formats
  };
}
