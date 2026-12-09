import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { mimeForFilePath } from "../lib/stt/mime.js";

export const CLIP_CATEGORIES = [
  "slow_clear",
  "fast_casual",
  "singlish_mixed",
  "noisy",
  "short_numbers_names"
] as const;

export type ClipCategory = (typeof CLIP_CATEGORIES)[number];

export const ClipCategorySchema = z.enum(CLIP_CATEGORIES);

export const GroundTruthClipSchema = z.object({
  id: z.string().trim().min(1, "Clip id must not be empty"),
  file: z.string().trim().min(1, "Clip file path must not be empty"),
  category: ClipCategorySchema,
  speaker: z.string().trim().min(1).optional(),
  format: z.string().trim().min(1).optional(),
  referenceSinhala: z
    .string()
    .trim()
    .min(1, "referenceSinhala must not be empty"),
  expectedMeaningEn: z
    .string()
    .trim()
    .min(1, "expectedMeaningEn must not be empty"),
  notes: z.string().optional()
});

export type GroundTruthClip = z.infer<typeof GroundTruthClipSchema>;

export const GroundTruthDatasetSchema = z
  .array(GroundTruthClipSchema)
  .min(1, "Ground truth dataset must contain at least 1 clip")
  .superRefine((clips, ctx) => {
    const seen = new Set<string>();
    clips.forEach((clip, idx) => {
      if (seen.has(clip.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate clip id "${clip.id}"`,
          path: [idx, "id"]
        });
      }
      seen.add(clip.id);
    });
  });

export interface ValidatedClip {
  clip: GroundTruthClip;
  resolvedPath: string;
  mimeType: string;
  format: string;
  exists: boolean;
  sizeBytes: number;
  warnings: string[];
}

export interface LoadedGroundTruth {
  jsonPath: string;
  clips: ValidatedClip[];
  missingFiles: string[];
  emptyFiles: string[];
  oversizeFiles: string[];
}

/** Vercel Hobby enforces a 4.5 MB request body limit; warn above 4 MB. */
export const MAX_RECOMMENDED_CLIP_BYTES = 4 * 1024 * 1024;

export async function loadGroundTruth(jsonPath: string): Promise<LoadedGroundTruth> {
  const absJsonPath = path.resolve(jsonPath);
  const raw = await readFile(absJsonPath, "utf8");
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Invalid JSON in ${absJsonPath}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const parsed = GroundTruthDatasetSchema.safeParse(parsedJson);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - [${issue.path.join(".")}] ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid ground truth schema in ${absJsonPath}:\n${issues}`);
  }

  const baseDir = path.dirname(absJsonPath);
  const clips: ValidatedClip[] = [];
  const missingFiles: string[] = [];
  const emptyFiles: string[] = [];
  const oversizeFiles: string[] = [];

  for (const clip of parsed.data) {
    const resolvedPath = path.resolve(baseDir, clip.file);
    const inferredExt = path.extname(resolvedPath).replace(/^\./, "").toLowerCase();
    const format = (clip.format ?? (inferredExt || "webm")).toLowerCase();
    const mimeType = mimeForFilePath(resolvedPath);
    const warnings: string[] = [];

    let exists = false;
    let sizeBytes = 0;

    try {
      const info = await stat(resolvedPath);
      if (info.isFile()) {
        exists = true;
        sizeBytes = info.size;
      }
    } catch {
      exists = false;
    }

    if (!exists) {
      missingFiles.push(clip.file);
      warnings.push(`Missing audio file: ${clip.file}`);
    } else if (sizeBytes === 0) {
      emptyFiles.push(clip.file);
      warnings.push(`Audio file is 0 bytes: ${clip.file}`);
    } else if (sizeBytes > MAX_RECOMMENDED_CLIP_BYTES) {
      oversizeFiles.push(clip.file);
      warnings.push(
        `Audio file exceeds 4 MB (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB); Vercel Hobby cap is 4.5 MB`
      );
    }

    clips.push({
      clip,
      resolvedPath,
      mimeType,
      format,
      exists,
      sizeBytes,
      warnings
    });
  }

  return {
    jsonPath: absJsonPath,
    clips,
    missingFiles,
    emptyFiles,
    oversizeFiles
  };
}
