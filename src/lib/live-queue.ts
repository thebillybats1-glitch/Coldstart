import type {
  HistoryTurn,
  TranscribeResponse,
  TranslateAndSuggestResponse
} from "../../shared/types";
import type { LiveAudioSegment } from "./live-audio";

/**
 * Transport abstraction for Live Listen.
 *
 * Current implementation uses chunked browser-VAD segments over `/api/transcribe`
 * + `/api/translate-and-suggest`. Keeping this narrow contract lets a future
 * WebSocket / Gemini Live transport plug into the same UI turn lifecycle if needed.
 */
export interface LiveListenTransport {
  transcribe: (segment: LiveAudioSegment) => Promise<TranscribeResponse>;
  translateAndSuggest: (params: {
    sinhalaText: string;
    history: HistoryTurn[];
    conversationNote?: string;
  }) => Promise<TranslateAndSuggestResponse>;
}

export interface LiveQueueCallbacks {
  getHistory: (excludeTurnId?: string) => HistoryTurn[];
  getConversationNote: () => string | undefined;
  createPlaceholderTurn: (params: { id: string; audioMs: number }) => void;
  updateTurnTranscribed: (turnId: string, stt: TranscribeResponse) => void;
  updateTurnTranslated: (
    turnId: string,
    translated: TranslateAndSuggestResponse
  ) => void;
  removeTurn: (turnId: string) => void;
  markTurnError: (turnId: string, message: string) => void;
  onPendingCountChange?: (count: number) => void;
  onAuthError?: (message: string) => void;
  onNonFatalError?: (message: string) => void;
}

export interface LiveQueueOptions {
  maxPending?: number;
  maxConcurrentStt?: number;
  makeTurnId?: () => string;
  isAuthError?: (err: unknown) => boolean;
}

type SttOutcome =
  | { ok: true; stt: TranscribeResponse }
  | { ok: false; err: unknown };

interface QueuedTurn {
  id: string;
  sttResultPromise: Promise<SttOutcome>;
}

/**
 * Filters out empty, pure-punctuation, or symbol-only Whisper noise hallucinations
 * so Live Listen stays clean during street/café background noise.
 */
export function isNoiseOnlyTranscript(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  // Strip Live Listen speaker/language prefixes ([SI], [EN]) before checking for speech
  const withoutTags = cleaned.replace(/\[(SI|EN)\]/gi, "");
  const meaningful = withoutTags.replace(/[\s.,!?;:'"()[\]{}\-–—…~`/\\|_*]+/g, "");
  return meaningful.length === 0;
}

function defaultIsAuthError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 401
  );
}

function defaultMakeId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Pipelined Live Listen processing queue:
 * 1. Never blocks browser VAD capture while network calls are in flight.
 * 2. Runs up to `maxConcurrentStt` (default 2) `/api/transcribe` calls concurrently
 *    so rapid back-to-back or overlapping utterances don't stall behind upload latency.
 * 3. Serializes `/api/translate-and-suggest` strictly in arrival order so turn N+1
 *    always receives turn N's freshly translated English context.
 * 4. Drops noise-only clips silently and enforces a bounded backlog (`maxPending`).
 */
export class LiveTurnQueue {
  private readonly transport: LiveListenTransport;
  private readonly callbacks: LiveQueueCallbacks;
  private readonly maxPending: number;
  private readonly maxConcurrentStt: number;
  private readonly makeTurnId: () => string;
  private readonly isAuthError: (err: unknown) => boolean;

  private sttStartQueue: Array<() => void> = [];
  private activeSttCount = 0;
  private translateQueue: QueuedTurn[] = [];
  private activeTurnId: string | null = null;
  private translating = false;
  private disposed = false;

  constructor(
    transport: LiveListenTransport,
    callbacks: LiveQueueCallbacks,
    options: LiveQueueOptions = {}
  ) {
    this.transport = transport;
    this.callbacks = callbacks;
    this.maxPending = options.maxPending ?? 4;
    this.maxConcurrentStt = options.maxConcurrentStt ?? 2;
    this.makeTurnId = options.makeTurnId ?? defaultMakeId;
    this.isAuthError = options.isAuthError ?? defaultIsAuthError;
  }

  getPendingCount(): number {
    return this.translateQueue.length + (this.translating ? 1 : 0);
  }

  /**
   * Enqueues a newly detected speech segment. Returns false if the queue is
   * saturated (prevents runaway API requests in very noisy environments).
   */
  enqueue(segment: LiveAudioSegment): boolean {
    if (this.disposed) return false;
    if (this.getPendingCount() >= this.maxPending) {
      this.callbacks.onNonFatalError?.(
        "Still catching up on earlier speech — brief segment skipped."
      );
      return false;
    }

    const id = this.makeTurnId();
    this.callbacks.createPlaceholderTurn({ id, audioMs: segment.durationMs });

    let resolveStt!: (res: SttOutcome) => void;
    const sttResultPromise = new Promise<SttOutcome>((resolve) => {
      resolveStt = resolve;
    });

    this.translateQueue.push({ id, sttResultPromise });
    this.emitPendingCount();

    const startStt = () => {
      if (this.disposed) {
        resolveStt({ ok: false, err: new Error("Live Listen cancelled") });
        return;
      }
      this.activeSttCount++;
      void this.transport
        .transcribe(segment)
        .then((stt) => {
          resolveStt({ ok: true, stt });
        })
        .catch((err: unknown) => {
          resolveStt({ ok: false, err });
        })
        .finally(() => {
          this.activeSttCount--;
          this.pumpSttQueue();
        });
    };

    if (this.activeSttCount < this.maxConcurrentStt) {
      startStt();
    } else {
      this.sttStartQueue.push(startStt);
    }

    void this.pumpTranslateQueue();
    return true;
  }

  /**
   * Cancels pending work and removes unfinished placeholder turns (used when
   * switching conversations, clearing data, unmounting, or hitting 401 auth errors).
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.activeTurnId) {
      this.callbacks.removeTurn(this.activeTurnId);
      this.activeTurnId = null;
    }
    for (const item of this.translateQueue) {
      this.callbacks.removeTurn(item.id);
    }
    this.sttStartQueue = [];
    this.translateQueue = [];
    this.translating = false;
    this.emitPendingCount();
  }

  private pumpSttQueue(): void {
    if (this.disposed) return;
    while (this.activeSttCount < this.maxConcurrentStt && this.sttStartQueue.length > 0) {
      const nextStart = this.sttStartQueue.shift();
      nextStart?.();
    }
  }

  private async pumpTranslateQueue(): Promise<void> {
    if (this.translating || this.disposed) return;
    this.translating = true;
    this.emitPendingCount();

    try {
      while (!this.disposed && this.translateQueue.length > 0) {
        const current = this.translateQueue.shift()!;
        this.activeTurnId = current.id;
        const sttOutcome = await current.sttResultPromise;

        if (this.disposed) {
          return;
        }

        if (!sttOutcome.ok) {
          const err = sttOutcome.err;
          const message =
            err instanceof Error ? err.message : "Live transcription failed.";
          if (this.isAuthError(err)) {
            this.callbacks.onAuthError?.(message);
            this.dispose();
            return;
          }
          this.callbacks.markTurnError(current.id, message);
          this.callbacks.onNonFatalError?.(message);
          this.activeTurnId = null;
          this.emitPendingCount();
          continue;
        }

        const stt = sttOutcome.stt;
        if (isNoiseOnlyTranscript(stt.text)) {
          this.callbacks.removeTurn(current.id);
          this.activeTurnId = null;
          this.emitPendingCount();
          continue;
        }

        const cleanedStt: TranscribeResponse = {
          ...stt,
          text: stt.text.trim()
        };
        this.callbacks.updateTurnTranscribed(current.id, cleanedStt);

        try {
          const history = this.callbacks.getHistory(current.id);
          const conversationNote = this.callbacks.getConversationNote();
          const translated = await this.transport.translateAndSuggest({
            sinhalaText: cleanedStt.text,
            history,
            conversationNote
          });

          if (this.disposed) return;
          this.callbacks.updateTurnTranslated(current.id, translated);
        } catch (err) {
          if (this.disposed) return;
          const message =
            err instanceof Error ? err.message : "Live translation failed.";
          if (this.isAuthError(err)) {
            this.callbacks.onAuthError?.(message);
            this.dispose();
            return;
          }
          this.callbacks.markTurnError(current.id, message);
          this.callbacks.onNonFatalError?.(message);
        }

        this.activeTurnId = null;
        this.emitPendingCount();
      }
    } finally {
      this.activeTurnId = null;
      this.translating = false;
      this.emitPendingCount();
    }
  }

  private emitPendingCount(): void {
    this.callbacks.onPendingCountChange?.(this.getPendingCount());
  }
}
