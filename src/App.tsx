import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AppSettings,
  Conversation,
  HealthResponse,
  HistoryTurn,
  PresetId,
  ReplyRegister,
  SuggestedReply,
  Turn
} from "../shared/types";
import { ConversationScreen } from "./components/ConversationScreen";
import { HistoryScreen } from "./components/HistoryScreen";
import { ReplyComposer } from "./components/ReplyComposer";
import { SettingsScreen } from "./components/SettingsScreen";
import { TurnDetailSheet } from "./components/TurnDetailSheet";
import {
  ApiClientError,
  fetchHealth,
  toSinhalaApi,
  transcribeAudio,
  translateAndSuggestApi,
  warmupStt
} from "./lib/api-client";
import { triggerHaptic } from "./lib/haptics";
import { getPresetById } from "./lib/presets";
import {
  clearAllAppData,
  createConversation,
  DEFAULT_SETTINGS,
  loadActiveConversationId,
  loadConsentDismissed,
  loadConversations,
  loadSettings,
  saveActiveConversationId,
  saveConsentDismissed,
  saveConversations,
  saveSettings
} from "./lib/storage";
import { usePwaInstall } from "./lib/usePwaInstall";

type ActiveScreen = "conversation" | "reply" | "history" | "settings";

export interface AppErrorState {
  message: string;
  isAuthError?: boolean;
}

function makeTurnId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildHistoryWindow(turns: readonly Turn[], excludeTurnId?: string): HistoryTurn[] {
  return turns
    .filter((t) => t.id !== excludeTurnId && t.status !== "error")
    .slice(-10)
    .map((t) => ({
      speaker: t.speaker,
      sinhalaText: t.sinhalaText,
      englishText: t.englishText
    }));
}

function getStarterRepliesForConversation(conv: Conversation): SuggestedReply[] {
  if (conv.turns.length > 0) return [];
  const preset = getPresetById(conv.presetId);
  return preset ? [...preset.starterReplies] : [];
}

function toErrorState(err: unknown, fallbackMessage: string): AppErrorState {
  if (err instanceof ApiClientError) {
    return {
      message: err.message,
      isAuthError: err.status === 401
    };
  }
  return {
    message: err instanceof Error ? err.message : fallbackMessage
  };
}

export function App() {
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const loaded = loadConversations();
    return loaded.length > 0 ? loaded : [createConversation()];
  });

  const [activeId, setActiveId] = useState<string>(() => {
    const saved = loadActiveConversationId();
    const loaded = loadConversations();
    if (saved && loaded.some((c) => c.id === saved)) {
      return saved;
    }
    return loaded[0]?.id ?? "";
  });

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [consentDismissed, setConsentDismissed] = useState<boolean>(() =>
    loadConsentDismissed()
  );
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  const [screen, setScreen] = useState<ActiveScreen>("conversation");
  const [selectedTurn, setSelectedTurn] = useState<Turn | null>(null);
  const [replyChip, setReplyChip] = useState<SuggestedReply | undefined>(undefined);
  const [suggestedReplies, setSuggestedReplies] = useState<SuggestedReply[]>(() => {
    const loaded = loadConversations();
    const saved = loadActiveConversationId();
    const initial =
      (saved ? loaded.find((c) => c.id === saved) : undefined) ?? loaded[0];
    return initial ? getStarterRepliesForConversation(initial) : [];
  });
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<AppErrorState | null>(null);
  const [rerecordTurnId, setRerecordTurnId] = useState<string | null>(null);
  const lastWarmupRef = useRef(0);
  const { canInstall, isInstalled, promptInstall } = usePwaInstall();

  const activeConversation = useMemo(() => {
    return (
      conversations.find((c) => c.id === activeId) ?? conversations[0]!
    );
  }, [conversations, activeId]);

  useEffect(() => {
    if (activeConversation.id !== activeId) {
      setActiveId(activeConversation.id);
    }
  }, [activeConversation.id, activeId]);

  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    saveActiveConversationId(activeConversation.id);
  }, [activeConversation.id]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!isOnline) return;
    void fetchHealth()
      .then((res) => setHealth(res))
      .catch(() => {
        // Offline or dev server unavailable
      });
  }, [isOnline]);

  const requestSttWarmup = useCallback(() => {
    if (!isOnline) return;
    if (!health?.availableEngines.includes("sinhaspeech-http")) return;
    if (settings.sttEngine && settings.sttEngine !== "sinhaspeech-http") return;
    const now = Date.now();
    if (now - lastWarmupRef.current <= 120_000) return;
    lastWarmupRef.current = now;
    void warmupStt(settings.accessCode);
  }, [isOnline, health, settings.sttEngine, settings.accessCode]);

  useEffect(() => {
    requestSttWarmup();
  }, [requestSttWarmup]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        requestSttWarmup();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [requestSttWarmup]);

  const updateActiveConversation = (
    updater: (prev: Conversation) => Conversation
  ) => {
    setConversations((prevList) =>
      prevList.map((c) => (c.id === activeConversation.id ? updater(c) : c))
    );
  };

  const processSinhalaTranscript = async (params: {
    sinhalaText: string;
    audioMs?: number;
    sttEngine?: string;
    sttConfidence?: number;
    fallbackFrom?: string;
    fallbackReason?: string;
    replaceTurnId?: string;
  }) => {
    setBusyLabel("Translating...");
    const history = buildHistoryWindow(
      activeConversation.turns,
      params.replaceTurnId
    );
    const translated = await translateAndSuggestApi({
      sinhalaText: params.sinhalaText,
      history,
      conversationNote: activeConversation.note,
      accessCode: settings.accessCode
    });

    const now = new Date().toISOString();
    if (params.replaceTurnId) {
      let updatedTurn: Turn | null = null;
      updateActiveConversation((conv) => ({
        ...conv,
        updatedAt: now,
        turns: conv.turns.map((t) => {
          if (t.id !== params.replaceTurnId) return t;
          updatedTurn = {
            ...t,
            audioMs: params.audioMs ?? t.audioMs,
            sinhalaText: params.sinhalaText,
            englishText: translated.englishText,
            sttEngine: params.sttEngine ?? t.sttEngine,
            sttConfidence: params.sttConfidence ?? t.sttConfidence,
            fallbackFrom: params.fallbackFrom,
            fallbackReason: params.fallbackReason,
            isUncertain: translated.isUncertain,
            uncertaintyNote: translated.uncertaintyNote,
            status: "ready"
          };
          return updatedTurn;
        })
      }));
      setSelectedTurn(updatedTurn);
    } else {
      const newTurn: Turn = {
        id: makeTurnId(),
        speaker: "them",
        createdAt: now,
        audioMs: params.audioMs,
        sinhalaText: params.sinhalaText,
        originalSinhalaText: params.sinhalaText,
        englishText: translated.englishText,
        sttEngine: params.sttEngine,
        sttConfidence: params.sttConfidence,
        fallbackFrom: params.fallbackFrom,
        fallbackReason: params.fallbackReason,
        isUncertain: translated.isUncertain,
        uncertaintyNote: translated.uncertaintyNote,
        status: "ready"
      };
      updateActiveConversation((conv) => ({
        ...conv,
        updatedAt: now,
        turns: [...conv.turns, newTurn]
      }));
    }

    setSuggestedReplies(translated.suggestedReplies);
  };

  const handleRecordedAudio = async (
    blob: Blob,
    mimeType: string,
    durationMs: number
  ) => {
    setErrorState(null);
    if (!isOnline) {
      triggerHaptic("error");
      setErrorState({
        message: "You are offline. Reconnect to transcribe and translate speech."
      });
      return;
    }

    setBusyLabel("Transcribing Sinhala...");
    const usingSinhaSpeech =
      settings.sttEngine === "sinhaspeech-http" ||
      (!settings.sttEngine && health?.defaultEngine === "sinhaspeech-http");
    const coldStartTimer = usingSinhaSpeech
      ? window.setTimeout(() => {
          setBusyLabel("Waking up speech engine (first use can take ~20s)...");
        }, 6000)
      : undefined;

    try {
      const stt = await transcribeAudio({
        blob,
        mimeType,
        engine: settings.sttEngine || undefined,
        languageHint: "si-en",
        accessCode: settings.accessCode
      });
      if (coldStartTimer !== undefined) {
        window.clearTimeout(coldStartTimer);
      }

      if (!stt.text.trim()) {
        triggerHaptic("error");
        setErrorState({
          message: "No clear speech was detected. Try speaking closer to the phone mic."
        });
        setBusyLabel(null);
        return;
      }

      const targetReplaceId = rerecordTurnId ?? undefined;
      setRerecordTurnId(null);

      await processSinhalaTranscript({
        sinhalaText: stt.text.trim(),
        audioMs: durationMs,
        sttEngine: stt.engine,
        sttConfidence: stt.confidence,
        fallbackFrom: stt.fallbackFrom,
        fallbackReason: stt.fallbackReason,
        replaceTurnId: targetReplaceId
      });
    } catch (err) {
      triggerHaptic("error");
      setErrorState(toErrorState(err, "Translation failed."));
    } finally {
      if (coldStartTimer !== undefined) {
        window.clearTimeout(coldStartTimer);
      }
      setBusyLabel(null);
    }
  };

  const handleTypedSinhala = async (sinhalaText: string) => {
    setErrorState(null);
    if (!isOnline) {
      setErrorState({
        message: "You are offline. Reconnect to translate new Sinhala text."
      });
      return;
    }
    try {
      await processSinhalaTranscript({
        sinhalaText,
        sttEngine: "manual-input"
      });
    } catch (err) {
      setErrorState(toErrorState(err, "Translation failed."));
    } finally {
      setBusyLabel(null);
    }
  };

  const handleEditAndRetranslate = async (
    turnId: string,
    editedSinhala: string
  ) => {
    setErrorState(null);
    setBusyLabel("Re-translating...");
    try {
      const history = buildHistoryWindow(activeConversation.turns, turnId);
      const translated = await translateAndSuggestApi({
        sinhalaText: editedSinhala,
        history,
        conversationNote: activeConversation.note,
        accessCode: settings.accessCode
      });

      const now = new Date().toISOString();
      updateActiveConversation((conv) => ({
        ...conv,
        updatedAt: now,
        turns: conv.turns.map((t) =>
          t.id === turnId
            ? {
                ...t,
                sinhalaText: editedSinhala,
                englishText: translated.englishText,
                isUncertain: translated.isUncertain,
                uncertaintyNote: translated.uncertaintyNote,
                userEdited: true,
                originalSinhalaText: t.originalSinhalaText ?? t.sinhalaText
              }
            : t
        )
      }));
      setSuggestedReplies(translated.suggestedReplies);
      setSelectedTurn(null);
    } catch (err) {
      setErrorState(toErrorState(err, "Re-translation failed."));
    } finally {
      setBusyLabel(null);
    }
  };

  const handleGenerateSinhalaReply = async (
    englishText: string,
    register: ReplyRegister
  ) => {
    setErrorState(null);
    setBusyLabel("Translating reply...");
    try {
      const history = buildHistoryWindow(activeConversation.turns);
      return await toSinhalaApi({
        englishText,
        register,
        history,
        conversationNote: activeConversation.note,
        accessCode: settings.accessCode
      });
    } catch (err) {
      const nextErr = toErrorState(err, "Could not translate reply.");
      setErrorState(nextErr);
      throw err;
    } finally {
      setBusyLabel(null);
    }
  };

  const handleAddMyTurn = (params: {
    englishText: string;
    sinhalaText: string;
    singlishText: string;
    register: ReplyRegister;
  }) => {
    const now = new Date().toISOString();
    const myTurn: Turn = {
      id: makeTurnId(),
      speaker: "me",
      createdAt: now,
      sinhalaText: params.sinhalaText,
      singlishText: params.singlishText,
      englishText: params.englishText,
      register: params.register,
      status: "ready"
    };
    updateActiveConversation((conv) => ({
      ...conv,
      updatedAt: now,
      turns: [...conv.turns, myTurn]
    }));
    setSuggestedReplies([]);
    setReplyChip(undefined);
    setScreen("conversation");
  };

  const handleApplyPreset = (presetId: PresetId) => {
    const preset = getPresetById(presetId);
    if (!preset) return;
    const now = new Date().toISOString();
    updateActiveConversation((conv) => ({
      ...conv,
      title:
        conv.turns.length === 0 &&
        (conv.title === "New Conversation" || Boolean(conv.presetId))
          ? preset.title
          : conv.title,
      note: preset.note,
      presetId: preset.id,
      updatedAt: now
    }));
    setSuggestedReplies([...preset.starterReplies]);
  };

  const handleCreateConversation = (
    title: string,
    note: string,
    presetId?: PresetId
  ) => {
    const created = createConversation({
      title,
      note,
      presetId,
      defaultRegister: settings.defaultRegister
    });
    setConversations((prev) => [created, ...prev]);
    setActiveId(created.id);
    setSuggestedReplies(getStarterRepliesForConversation(created));
    setScreen("conversation");
  };

  const handleDeleteConversation = (id: string) => {
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fresh = createConversation({
          defaultRegister: settings.defaultRegister
        });
        setActiveId(fresh.id);
        setSuggestedReplies([]);
        return [fresh];
      }
      if (activeId === id) {
        const nextActive = remaining[0]!;
        setActiveId(nextActive.id);
        setSuggestedReplies(getStarterRepliesForConversation(nextActive));
      }
      return remaining;
    });
  };

  const handleClearAll = () => {
    clearAllAppData();
    const fresh = createConversation();
    setConversations([fresh]);
    setActiveId(fresh.id);
    setSettings({ ...DEFAULT_SETTINGS });
    setConsentDismissed(false);
    setSuggestedReplies([]);
    setSelectedTurn(null);
    setErrorState(null);
    setScreen("conversation");
  };

  return (
    <div className="mx-auto h-full w-full max-w-md bg-stone-50 shadow-sm sm:border-x sm:border-stone-200">
      {screen === "conversation" && (
        <ConversationScreen
          conversation={activeConversation}
          settings={settings}
          isOnline={isOnline}
          consentDismissed={consentDismissed}
          onDismissConsent={() => {
            setConsentDismissed(true);
            saveConsentDismissed(true);
          }}
          suggestedReplies={suggestedReplies}
          busyLabel={busyLabel}
          errorState={errorState}
          onClearError={() => setErrorState(null)}
          onOpenHistory={() => setScreen("history")}
          onOpenSettings={() => setScreen("settings")}
          onApplyPreset={handleApplyPreset}
          onSelectTurn={(t) => setSelectedTurn(t)}
          onSelectSuggestedReply={(chip) => {
            setErrorState(null);
            setReplyChip(chip);
            setScreen("reply");
          }}
          onOpenCustomReply={() => {
            setErrorState(null);
            setReplyChip(undefined);
            setScreen("reply");
          }}
          onRecordedAudio={handleRecordedAudio}
          onRecordStart={requestSttWarmup}
          onSubmitTypedSinhala={handleTypedSinhala}
          rerecordTurnId={rerecordTurnId}
          onCancelRerecord={() => setRerecordTurnId(null)}
        />
      )}

      {screen === "reply" && (
        <ReplyComposer
          initialChip={replyChip}
          defaultRegister={settings.defaultRegister}
          showSinglish={settings.showSinglish}
          busy={Boolean(busyLabel)}
          errorMessage={errorState?.message ?? null}
          onGenerateSinhala={handleGenerateSinhalaReply}
          onAddToConversation={handleAddMyTurn}
          onBack={() => {
            setErrorState(null);
            setScreen("conversation");
          }}
        />
      )}

      {screen === "history" && (
        <HistoryScreen
          conversations={conversations}
          activeId={activeConversation.id}
          onSelectConversation={(id) => {
            setActiveId(id);
            const selected = conversations.find((c) => c.id === id);
            setSuggestedReplies(
              selected ? getStarterRepliesForConversation(selected) : []
            );
            setScreen("conversation");
          }}
          onCreateConversation={handleCreateConversation}
          onDeleteConversation={handleDeleteConversation}
          onBack={() => setScreen("conversation")}
        />
      )}

      {screen === "settings" && (
        <SettingsScreen
          settings={settings}
          health={health}
          canInstall={canInstall}
          isInstalled={isInstalled}
          onPromptInstall={promptInstall}
          onUpdateSettings={setSettings}
          onClearAllData={handleClearAll}
          onBack={() => setScreen("conversation")}
        />
      )}

      {selectedTurn && (
        <TurnDetailSheet
          turn={selectedTurn}
          busy={Boolean(busyLabel)}
          onClose={() => setSelectedTurn(null)}
          onSaveAndRetranslate={handleEditAndRetranslate}
          onStartRerecord={(turnId) => {
            setSelectedTurn(null);
            setRerecordTurnId(turnId);
          }}
        />
      )}
    </div>
  );
}

export default App;
