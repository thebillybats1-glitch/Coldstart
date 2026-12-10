import type {
  AppSettings,
  Conversation,
  PresetId,
  ReplyRegister
} from "../../shared/types";

const CONVERSATIONS_KEY = "st_conversations_v1";
const ACTIVE_CONV_KEY = "st_active_conversation_v1";
const SETTINGS_KEY = "st_settings_v1";
const CONSENT_DISMISSED_KEY = "st_consent_dismissed_v1";

export const DEFAULT_SETTINGS: AppSettings = {
  sttEngine: "",
  showSinglish: true,
  textSize: "M",
  accessCode: "",
  defaultRegister: "polite",
  vadSensitivity: "balanced",
  apiBaseUrl: "",
  connectivityMode: "auto"
};

export function createConversation(params?: {
  title?: string;
  note?: string;
  presetId?: PresetId;
  defaultRegister?: ReplyRegister;
}): Conversation {
  const now = new Date().toISOString();
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    title: params?.title?.trim() || "New Conversation",
    startedAt: now,
    updatedAt: now,
    defaultRegister: params?.defaultRegister ?? "polite",
    turns: [],
    note: params?.note?.trim() || undefined,
    presetId: params?.presetId
  };
}

export function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Conversation[];
    if (!Array.isArray(parsed)) return [];
    return [...parsed].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  try {
    const sorted = [...conversations].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(sorted));
  } catch {
    // ignore quota errors gracefully
  }
}

export function loadActiveConversationId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_CONV_KEY);
  } catch {
    return null;
  }
}

export function saveActiveConversationId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_CONV_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_CONV_KEY);
    }
  } catch {
    // ignore
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export function loadConsentDismissed(): boolean {
  try {
    return localStorage.getItem(CONSENT_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveConsentDismissed(dismissed: boolean): void {
  try {
    if (dismissed) {
      localStorage.setItem(CONSENT_DISMISSED_KEY, "1");
    } else {
      localStorage.removeItem(CONSENT_DISMISSED_KEY);
    }
  } catch {
    // ignore
  }
}

export function clearAllAppData(): void {
  try {
    localStorage.removeItem(CONVERSATIONS_KEY);
    localStorage.removeItem(ACTIVE_CONV_KEY);
    localStorage.removeItem(SETTINGS_KEY);
    localStorage.removeItem(CONSENT_DISMISSED_KEY);
  } catch {
    // ignore
  }
}
