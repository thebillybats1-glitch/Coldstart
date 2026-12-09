import path from "node:path";

const MIME_TO_EXT: Record<string, string> = {
  "audio/webm": ".webm",
  "audio/mp4": ".m4a",
  "audio/m4a": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "audio/wave": ".wav",
  "audio/x-wav": ".wav",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac",
  "video/mp4": ".mp4",
  "video/webm": ".webm"
};

const EXT_TO_MIME: Record<string, string> = {
  ".webm": "audio/webm",
  ".m4a": "audio/mp4",
  ".mp4": "audio/mp4",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".flac": "audio/flac"
};

/**
 * Removes codec or container parameters, e.g. `"audio/webm;codecs=opus"` -> `"audio/webm"`.
 */
export function stripMimeParams(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return base || "audio/webm";
}

/**
 * Returns the canonical file extension for a MIME type (defaults to `.webm`).
 */
export function extensionForMime(mimeType: string): string {
  const base = stripMimeParams(mimeType);
  return MIME_TO_EXT[base] ?? ".webm";
}

/**
 * Infers the base MIME type from a file path extension (defaults to `audio/webm`).
 */
export function mimeForFilePath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return EXT_TO_MIME[ext] ?? "audio/webm";
}

/**
 * Normalizes MIME types for Gemini `inlineData`, stripping codec parameters and
 * mapping non-standard aliases like `audio/m4a` / `audio/mp3`.
 */
export function geminiMimeType(mimeType: string): string {
  const base = stripMimeParams(mimeType);
  if (base === "audio/m4a" || base === "audio/x-m4a") {
    return "audio/mp4";
  }
  if (base === "audio/mp3") {
    return "audio/mpeg";
  }
  if (base === "audio/wave" || base === "audio/x-wav") {
    return "audio/wav";
  }
  if (base === "audio/x-flac") {
    return "audio/flac";
  }
  return base;
}
