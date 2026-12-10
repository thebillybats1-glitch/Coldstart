import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  History,
  Keyboard,
  MessageSquarePlus,
  Mic,
  Settings,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X
} from "lucide-react";
import type {
  AppSettings,
  Conversation,
  PresetId,
  SuggestedReply,
  Turn
} from "../../shared/types";
import type { AppErrorState } from "../App";
import { startAudioRecording, type ActiveRecording } from "../lib/audio";
import { triggerHaptic } from "../lib/haptics";
import { CONVERSATION_PRESETS } from "../lib/presets";
import { SinhalineLogo } from "./SinhalineLogo";

interface ConversationScreenProps {
  conversation: Conversation;
  settings: AppSettings;
  isOnline: boolean;
  consentDismissed: boolean;
  onDismissConsent: () => void;
  suggestedReplies: SuggestedReply[];
  busyLabel: string | null;
  errorState: AppErrorState | null;
  onClearError: () => void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
  onApplyPreset: (presetId: PresetId) => void;
  onSelectTurn: (turn: Turn) => void;
  onSelectSuggestedReply: (reply: SuggestedReply) => void;
  onOpenCustomReply: () => void;
  onRecordedAudio: (blob: Blob, mimeType: string, durationMs: number) => Promise<void>;
  onRecordStart?: () => void;
  onSubmitTypedSinhala: (sinhalaText: string) => Promise<void>;
  rerecordTurnId: string | null;
  onCancelRerecord: () => void;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function ConversationScreen({
  conversation,
  settings,
  isOnline,
  consentDismissed,
  onDismissConsent,
  suggestedReplies,
  busyLabel,
  errorState,
  onClearError,
  onOpenHistory,
  onOpenSettings,
  onApplyPreset,
  onSelectTurn,
  onSelectSuggestedReply,
  onOpenCustomReply,
  onRecordedAudio,
  onRecordStart,
  onSubmitTypedSinhala,
  rerecordTurnId,
  onCancelRerecord
}: ConversationScreenProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [showTypeBox, setShowTypeBox] = useState(false);
  const [typedSinhala, setTypedSinhala] = useState("");
  const [micError, setMicError] = useState<string | null>(null);

  const recordingRef = useRef<ActiveRecording | null>(null);
  const pointerHeldRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [conversation.turns.length, busyLabel]);

  useEffect(() => {
    if (!isRecording) {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  useEffect(() => {
    return () => {
      recordingRef.current?.cancel();
      recordingRef.current = null;
    };
  }, []);

  const beginHold = async (e: React.PointerEvent<HTMLButtonElement>) => {
    if (busyLabel || isRecording || !isOnline) return;
    onRecordStart?.();
    e.preventDefault();
    setMicError(null);
    onClearError();
    pointerHeldRef.current = true;
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if synthetic event
    }

    try {
      const rec = await startAudioRecording(() => {
        // Auto-stop reached at 60s
        void finishHold();
      });
      if (!pointerHeldRef.current) {
        // User released while getUserMedia prompt was open
        const result = await rec.stop();
        if (result.durationMs >= 350 && result.blob.size > 0) {
          triggerHaptic("stop");
          await onRecordedAudio(result.blob, result.mimeType, result.durationMs);
        }
        return;
      }
      recordingRef.current = rec;
      setIsRecording(true);
      triggerHaptic("start");
    } catch (err) {
      pointerHeldRef.current = false;
      activePointerIdRef.current = null;
      triggerHaptic("error");
      setMicError(err instanceof Error ? err.message : "Could not start recording.");
    }
  };

  const finishHold = async (e?: React.PointerEvent<HTMLButtonElement>) => {
    if (e) {
      e.preventDefault();
      if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
        return;
      }
    }
    pointerHeldRef.current = false;
    activePointerIdRef.current = null;

    const rec = recordingRef.current;
    if (!rec) {
      setIsRecording(false);
      return;
    }

    recordingRef.current = null;
    setIsRecording(false);
    triggerHaptic("stop");

    try {
      const { blob, mimeType, durationMs } = await rec.stop();
      if (durationMs < 350 || blob.size < 200) {
        triggerHaptic("error");
        setMicError("Recording was too short. Hold the button while speaking.");
        return;
      }
      await onRecordedAudio(blob, mimeType, durationMs);
    } catch (err) {
      triggerHaptic("error");
      setMicError(err instanceof Error ? err.message : "Recording failed.");
    }
  };

  const handleTypedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = typedSinhala.trim();
    if (!cleaned || busyLabel) return;
    setTypedSinhala("");
    setShowTypeBox(false);
    await onSubmitTypedSinhala(cleaned);
  };

  const activeErrorMessage = micError || errorState?.message || null;
  const showAuthShortcut = !micError && Boolean(errorState?.isAuthError);

  return (
    <div className={`flex h-full flex-col bg-stone-50 text-scale-${settings.textSize}`}>
      {/* Header */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-stone-200 bg-white/95 px-3 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] backdrop-blur">
        <button
          type="button"
          onClick={onOpenHistory}
          aria-label="Open conversation history"
          className="flex h-11 min-w-11 items-center justify-center rounded-xl text-stone-700 hover:bg-stone-100 active:bg-stone-200"
        >
          <History className="h-5 w-5" />
        </button>

        <div className="flex min-w-0 flex-1 items-center justify-center gap-2 px-2">
          <SinhalineLogo className="h-7 w-7 shrink-0" />
          <div className="min-w-0 text-left">
            <h1 className="truncate text-sm font-semibold text-stone-900">
              {conversation.title}
            </h1>
            {conversation.note ? (
              <p className="truncate text-[11px] text-teal-700">{conversation.note}</p>
            ) : (
              <p className="truncate text-[11px] text-stone-500">
                Sinhaline · Sinhala ↔ English
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
          className="flex h-11 min-w-11 items-center justify-center rounded-xl text-stone-700 hover:bg-stone-100 active:bg-stone-200"
        >
          <Settings className="h-5 w-5" />
        </button>
      </header>

      {/* Main Scrollable Thread */}
      <main className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {!isOnline && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">You are offline</p>
              <p className="mt-0.5 text-amber-900">
                Saved conversations and starter Sinhala cards still work. Reconnect to translate live speech.
              </p>
            </div>
          </div>
        )}

        {!consentDismissed && (
          <div className="rounded-2xl border border-teal-200 bg-teal-50/80 p-3 text-xs text-teal-950 shadow-xs">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
              <div className="flex-1 space-y-1">
                <p className="font-semibold">Live conversation reminder</p>
                <p className="leading-relaxed text-teal-900">
                  Audio is recorded only while you hold the button and discarded after transcription. Ask the other person if they are okay with using a translator, and avoid sensitive passwords or bank details on free tiers.
                </p>
              </div>
              <button
                type="button"
                onClick={onDismissConsent}
                aria-label="Dismiss reminder"
                className="rounded-lg p-1 text-teal-700 hover:bg-teal-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {conversation.turns.length === 0 && !busyLabel && (
          <div className="mx-auto my-4 max-w-sm space-y-3 rounded-2xl border border-dashed border-stone-300 bg-white p-4 text-center">
            <div className="flex justify-center">
              <SinhalineLogo className="h-10 w-10" />
            </div>
            <div>
              <p className="text-sm font-semibold text-stone-900">
                Ready to translate
              </p>
              <p className="mt-1 text-xs leading-relaxed text-stone-500">
                Hold the button below while someone speaks Sinhala or Singlish.
              </p>
            </div>
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-medium uppercase tracking-wide text-stone-500">
                Quick scenario preset
              </p>
              <div className="flex flex-wrap justify-center gap-1.5">
                {CONVERSATION_PRESETS.map((preset) => {
                  const selected = conversation.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onApplyPreset(preset.id)}
                      className={`min-h-9 rounded-full border px-3 text-xs font-medium transition ${
                        selected
                          ? "border-teal-700 bg-teal-700 text-white"
                          : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {conversation.turns.map((turn) => {
          const isThem = turn.speaker === "them";
          return (
            <div
              key={turn.id}
              className={`flex ${isThem ? "justify-start" : "justify-end"}`}
            >
              <button
                type="button"
                onClick={() => onSelectTurn(turn)}
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-left shadow-xs transition active:scale-[0.99] ${
                  isThem
                    ? "rounded-tl-sm border border-stone-200 bg-white text-stone-900"
                    : "rounded-tr-sm bg-teal-700 text-white"
                }`}
              >
                <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px] opacity-85">
                  <span className="font-medium">
                    {isThem ? "Them (Sinhala)" : `You (${turn.register ?? "polite"})`}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {isThem && turn.fallbackFrom && (
                      <span
                        title={`Fallback from ${turn.fallbackFrom}`}
                        className="inline-flex items-center rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-800"
                      >
                        Gemini fallback
                      </span>
                    )}
                    {turn.isUncertain && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        <AlertTriangle className="h-3 w-3" />
                        Uncertain
                      </span>
                    )}
                  </div>
                </div>

                {isThem ? (
                  <>
                    <p
                      className="font-sinhala leading-relaxed text-stone-900"
                      style={{ fontSize: "var(--si-base)" }}
                    >
                      {turn.sinhalaText}
                    </p>
                    <p
                      className="mt-1.5 border-t border-stone-100 pt-1.5 font-medium leading-snug text-stone-800"
                      style={{ fontSize: "var(--en-base)" }}
                    >
                      {turn.englishText}
                    </p>
                    {turn.uncertaintyNote && (
                      <p className="mt-1 text-xs text-amber-700">
                        {turn.uncertaintyNote}
                      </p>
                    )}
                    <p className="mt-1 text-[10px] text-stone-400">
                      Tap to edit Sinhala or re-record
                    </p>
                  </>
                ) : (
                  <>
                    <p
                      className="font-medium leading-snug"
                      style={{ fontSize: "var(--en-base)" }}
                    >
                      {turn.englishText}
                    </p>
                    <p
                      className="font-sinhala mt-1.5 border-t border-teal-600/60 pt-1.5 leading-relaxed text-teal-50"
                      style={{ fontSize: "var(--si-base)" }}
                    >
                      {turn.sinhalaText}
                    </p>
                    {settings.showSinglish && turn.singlishText && (
                      <p className="mt-1 text-xs italic text-teal-100">
                        {turn.singlishText}
                      </p>
                    )}
                  </>
                )}
              </button>
            </div>
          );
        })}

        {busyLabel && (
          <div className="flex justify-start" role="status" aria-live="polite">
            <div className="inline-flex items-center gap-2 rounded-2xl border border-teal-200 bg-white px-3.5 py-2.5 text-sm text-teal-800 shadow-xs">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-teal-600" />
              <span>{busyLabel}</span>
            </div>
          </div>
        )}

        <div ref={threadEndRef} />
      </main>

      {/* Bottom Dock: Suggested Chips, Alerts, Hold-to-Record */}
      <footer className="space-y-2 border-t border-stone-200 bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">
        {activeErrorMessage && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            <div className="flex-1 space-y-1">
              <p>{activeErrorMessage}</p>
              {showAuthShortcut && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="font-semibold text-rose-900 underline"
                >
                  Open Settings to enter access code
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setMicError(null);
                onClearError();
              }}
              aria-label="Dismiss error"
              className="shrink-0 rounded p-0.5 hover:bg-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {rerecordTurnId && (
          <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
            <span>Re-recording selected turn — hold button below</span>
            <button
              type="button"
              onClick={onCancelRerecord}
              className="font-semibold underline"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Suggested Reply Chips + Write / Type */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {suggestedReplies.map((chip, idx) => (
            <button
              key={`${chip.english}-${idx}`}
              type="button"
              onClick={() => onSelectSuggestedReply(chip)}
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100 active:bg-teal-200"
            >
              <Sparkles className="h-3.5 w-3.5 text-teal-700" />
              <span>{chip.english}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={onOpenCustomReply}
            className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-100"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 text-stone-600" />
            <span>Write reply</span>
          </button>
          <button
            type="button"
            onClick={() => setShowTypeBox((prev) => !prev)}
            title="Type Sinhala text directly without mic"
            className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs text-stone-600 hover:bg-stone-100"
          >
            <Keyboard className="h-3.5 w-3.5" />
            <span>Type</span>
          </button>
        </div>

        {showTypeBox && (
          <form onSubmit={handleTypedSubmit} className="flex gap-2">
            <input
              type="text"
              value={typedSinhala}
              onChange={(e) => setTypedSinhala(e.target.value)}
              placeholder="Paste or type Sinhala / Singlish..."
              className="font-sinhala min-h-11 flex-1 rounded-xl border border-stone-300 px-3 text-base focus:border-teal-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!typedSinhala.trim() || Boolean(busyLabel) || !isOnline}
              className="min-h-11 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              Go
            </button>
          </form>
        )}

        {/* Large Hold-to-Record Button */}
        <button
          type="button"
          disabled={Boolean(busyLabel) || !isOnline}
          onPointerDown={beginHold}
          onPointerUp={finishHold}
          onPointerCancel={finishHold}
          onContextMenu={(e) => e.preventDefault()}
          className={`no-touch-callout flex h-20 w-full items-center justify-center gap-3 rounded-2xl px-4 text-base font-semibold shadow-sm transition ${
            isRecording
              ? "scale-[0.99] bg-rose-600 text-white ring-4 ring-rose-200"
              : "bg-teal-700 text-white hover:bg-teal-800 active:scale-[0.99] active:bg-teal-900 disabled:opacity-55"
          }`}
        >
          <Mic className={`h-6 w-6 shrink-0 ${isRecording ? "animate-pulse" : ""}`} />
          <span className="truncate">
            {isRecording
              ? `Recording ${formatTimer(elapsedSec)} / 1:00 — Release`
              : !isOnline
                ? "Offline — Reconnect to Record"
                : busyLabel
                  ? busyLabel
                  : rerecordTurnId
                    ? "Hold to Re-record"
                    : "Hold to Record Sinhala"}
          </span>
        </button>

        <p className="text-center text-[11px] text-stone-400">
          Translations may contain errors. Verify prices, times, and important details.
        </p>
      </footer>
    </div>
  );
}
