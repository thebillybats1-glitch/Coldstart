export const MAX_RECORDING_MS = 60_000;

export interface ActiveRecording {
  mimeType: string;
  stop: () => Promise<{ blob: Blob; mimeType: string; durationMs: number }>;
  cancel: () => void;
}

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4"
] as const;

export function detectSupportedAudioMime(): string {
  if (typeof MediaRecorder === "undefined") {
    return "";
  }
  if (typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  for (const candidate of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return "";
}

export async function startAudioRecording(
  onAutoStop?: () => void
): Promise<ActiveRecording> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    throw new Error(
      "Microphone recording is not supported in this browser. Try Android Chrome or HTTPS."
    );
  }

  if (typeof MediaRecorder === "undefined") {
    throw new Error("MediaRecorder is not supported in this browser.");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true
      }
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      throw new Error(
        "Microphone permission was denied. Allow mic access in your browser settings and try again."
      );
    }
    if (name === "NotFoundError") {
      throw new Error("No microphone was found on this device.");
    }
    throw new Error(
      err instanceof Error ? err.message : "Could not access microphone."
    );
  }

  const preferredMime = detectSupportedAudioMime();
  const options: MediaRecorderOptions = {
    audioBitsPerSecond: 24_000
  };
  if (preferredMime) {
    options.mimeType = preferredMime;
  }

  const recorder = new MediaRecorder(stream, options);
  const actualMime = recorder.mimeType || preferredMime || "audio/webm";
  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  let stopped = false;

  const stopTracks = () => {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  };

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const stopPromise = new Promise<{
    blob: Blob;
    mimeType: string;
    durationMs: number;
  }>((resolve, reject) => {
    recorder.onstop = () => {
      stopTracks();
      const durationMs = Date.now() - startedAt;
      const blob = new Blob(chunks, { type: actualMime });
      resolve({ blob, mimeType: actualMime, durationMs });
    };
    recorder.onerror = () => {
      stopTracks();
      reject(new Error("Audio recording failed unexpectedly."));
    };
  });

  const maxTimer = window.setTimeout(() => {
    if (!stopped && recorder.state === "recording") {
      stopped = true;
      recorder.stop();
      onAutoStop?.();
    }
  }, MAX_RECORDING_MS);

  recorder.start(250);

  return {
    mimeType: actualMime,
    stop: async () => {
      window.clearTimeout(maxTimer);
      if (!stopped && recorder.state !== "inactive") {
        stopped = true;
        recorder.stop();
      }
      return stopPromise;
    },
    cancel: () => {
      window.clearTimeout(maxTimer);
      stopped = true;
      if (recorder.state !== "inactive") {
        recorder.stop();
      } else {
        stopTracks();
      }
    }
  };
}
