import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  AudioLines,
  CheckCircle2,
  Download,
  Lock,
  Trash2,
  Volume2
} from "lucide-react";
import type {
  AppSettings,
  HealthResponse,
  ReplyRegister,
  TextSize,
  VadSensitivity
} from "../../shared/types";
import { getSinhalaTtsStatus, subscribeVoicesChanged } from "../lib/tts";
import { VAD_SENSITIVITY_PRESETS } from "../lib/vad";
import { SinhalineLogo } from "./SinhalineLogo";

interface SettingsScreenProps {
  settings: AppSettings;
  health: HealthResponse | null;
  canInstall: boolean;
  isInstalled: boolean;
  onPromptInstall: () => Promise<boolean>;
  onUpdateSettings: (next: AppSettings) => void;
  onClearAllData: () => void;
  onBack: () => void;
}

const TEXT_SIZES: readonly TextSize[] = ["S", "M", "L"];
const REGISTERS: readonly ReplyRegister[] = ["casual", "polite", "formal"];
const VAD_SENSITIVITIES: readonly VadSensitivity[] = ["quiet", "balanced", "noisy"];

export function SettingsScreen({
  settings,
  health,
  canInstall,
  isInstalled,
  onPromptInstall,
  onUpdateSettings,
  onClearAllData,
  onBack
}: SettingsScreenProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [ttsStatus, setTtsStatus] = useState(() => getSinhalaTtsStatus());

  useEffect(() => {
    const sync = () => setTtsStatus(getSinhalaTtsStatus());
    sync();
    return subscribeVoicesChanged(sync);
  }, []);

  const update = (patch: Partial<AppSettings>) => {
    onUpdateSettings({ ...settings, ...patch });
  };

  const engines = health?.availableEngines ?? [];

  return (
    <div className="flex h-full flex-col bg-stone-50">
      <header className="flex items-center justify-between border-b border-stone-200 bg-white px-3 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversation"
          className="flex h-11 min-w-11 items-center justify-center rounded-xl text-stone-700 hover:bg-stone-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-base font-semibold text-stone-900">Settings</h1>
        <div className="w-11" />
      </header>

      <main className="flex-1 space-y-4 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {/* App Brand & Install */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <SinhalineLogo className="h-10 w-10 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-stone-900">Sinhaline</p>
                <p className="text-xs text-stone-500">
                  Sinhala & Singlish live translator
                </p>
              </div>
            </div>
            {isInstalled && (
              <span className="rounded-full bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800">
                Installed
              </span>
            )}
          </div>

          {canInstall && (
            <button
              type="button"
              onClick={() => void onPromptInstall()}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            >
              <Download className="h-4 w-4" />
              <span>Install Sinhaline App</span>
            </button>
          )}
        </section>

        {/* Backend Status */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <CheckCircle2
              className={`h-4 w-4 ${health?.ok ? "text-teal-700" : "text-amber-600"}`}
            />
            <span>Backend Status</span>
          </div>
          {health ? (
            <div className="space-y-1 text-xs text-stone-600">
              <p>
                Speech engines:{" "}
                <span className="font-medium text-stone-800">
                  {engines.length > 0 ? engines.join(", ") : "None configured"}
                </span>
              </p>
              <p>
                Translator LLM:{" "}
                <span className="font-medium text-stone-800">
                  {health.llmProvider
                    ? `${health.llmProvider} (${health.llmModel})`
                    : "None configured"}
                </span>
              </p>
            </div>
          ) : (
            <p className="text-xs text-stone-500">Checking /api/health...</p>
          )}
        </section>

        {/* Sinhala Voice Read-Aloud Status */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Volume2 className="h-4 w-4 text-teal-700" />
            <span>Sinhala Read-Aloud Voice</span>
          </div>
          <p className="text-xs text-stone-600">
            {ttsStatus.hasSinhalaVoice
              ? `Ready: ${ttsStatus.voiceName} (${ttsStatus.voice?.lang})`
              : ttsStatus.supported
                ? "No Sinhala voice on this device. Install Sinhala in Android Speech Services to enable read-aloud, or use the Singlish guide."
                : "Speech synthesis is not supported in this browser."}
          </p>
        </section>

        {/* Speech Engine */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-2">
          <label
            htmlFor="stt-engine-select"
            className="block text-sm font-semibold text-stone-900"
          >
            Speech-to-Text Engine
          </label>
          <select
            id="stt-engine-select"
            value={settings.sttEngine}
            onChange={(e) => update({ sttEngine: e.target.value })}
            className="min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-900 focus:border-teal-600 focus:outline-none"
          >
            <option value="">
              Auto ({health?.defaultEngine ?? "server default"})
            </option>
            {engines.map((eng) => (
              <option key={eng} value={eng}>
                {eng}
              </option>
            ))}
          </select>
        </section>

        {/* Live Listen (Hands-Free VAD) */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <AudioLines className="h-4 w-4 text-teal-700" />
            <span>Live Listen (Hands-Free)</span>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-stone-800">
              Voice Detection Sensitivity
            </p>
            <div className="grid grid-cols-3 gap-2">
              {VAD_SENSITIVITIES.map((sens) => (
                <button
                  key={sens}
                  type="button"
                  onClick={() => update({ vadSensitivity: sens })}
                  className={`min-h-11 rounded-xl text-xs font-semibold ${
                    settings.vadSensitivity === sens
                      ? "bg-teal-700 text-white"
                      : "border border-stone-200 bg-stone-50 text-stone-700"
                  }`}
                >
                  {VAD_SENSITIVITY_PRESETS[sens].shortLabel}
                </button>
              ))}
            </div>
            <p className="text-xs text-stone-500">
              {VAD_SENSITIVITY_PRESETS[settings.vadSensitivity].description}
            </p>
          </div>

          <div className="rounded-xl border border-sky-100 bg-sky-50/70 p-3 text-xs leading-relaxed text-sky-950">
            <p className="font-semibold">Engine Routing</p>
            <p className="mt-0.5 text-sky-900">
              Hold-to-Record uses <span className="font-medium">sinhaspeech-http</span> by default for highest Sinhala accuracy. Live Listen routes VAD chunks to <span className="font-medium">gemini-flash-audio</span> to separate overlapping English &amp; Sinhala speech and preserve Modal GPU credits.
            </p>
          </div>
        </section>

        {/* Display Preferences */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-stone-900">
                Show Singlish Guide
              </p>
              <p className="text-xs text-stone-500">
                Show Latin phonetic guide under Sinhala replies so you can read them aloud
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.showSinglish}
              onClick={() => update({ showSinglish: !settings.showSinglish })}
              className={`relative h-8 w-14 shrink-0 rounded-full transition ${
                settings.showSinglish ? "bg-teal-700" : "bg-stone-300"
              }`}
            >
              <span
                className={`block h-6 w-6 translate-y-1 rounded-full bg-white shadow-xs transition ${
                  settings.showSinglish ? "translate-x-7" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-semibold text-stone-900">Text Size</p>
            <div className="grid grid-cols-3 gap-2">
              {TEXT_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => update({ textSize: sz })}
                  className={`min-h-11 rounded-xl text-sm font-semibold ${
                    settings.textSize === sz
                      ? "bg-teal-700 text-white"
                      : "border border-stone-200 bg-stone-50 text-stone-700"
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-semibold text-stone-900">
              Default Reply Tone
            </p>
            <div className="grid grid-cols-3 gap-2">
              {REGISTERS.map((reg) => (
                <button
                  key={reg}
                  type="button"
                  onClick={() => update({ defaultRegister: reg })}
                  className={`min-h-11 rounded-xl text-xs font-semibold capitalize ${
                    settings.defaultRegister === reg
                      ? "bg-teal-700 text-white"
                      : "border border-stone-200 bg-stone-50 text-stone-700"
                  }`}
                >
                  {reg}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Access Code */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-2">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-stone-600" />
            <label
              htmlFor="app-access-code"
              className="text-sm font-semibold text-stone-900"
            >
              App Access Code {health?.accessCodeRequired ? "(Required)" : "(Optional)"}
            </label>
          </div>
          <input
            id="app-access-code"
            type="password"
            value={settings.accessCode}
            onChange={(e) => update({ accessCode: e.target.value })}
            placeholder="Enter code if server sets APP_ACCESS_CODE"
            className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
          />
        </section>

        {/* Privacy & Clear Data */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-3">
          <p className="text-sm font-semibold text-stone-900">
            On-Device Privacy
          </p>
          <p className="text-xs leading-relaxed text-stone-600">
            Conversations are saved only in this browser&apos;s localStorage. Audio clips are never stored on the server or on your phone.
          </p>

          {confirmClear ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmClear(false);
                  onClearAllData();
                }}
                className="min-h-12 flex-1 rounded-xl bg-rose-600 text-sm font-semibold text-white"
              >
                Confirm Clear All Data
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-12 rounded-xl border border-stone-300 px-4 text-sm font-medium text-stone-700"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 text-sm font-semibold text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-4 w-4" />
              <span>Clear All Data</span>
            </button>
          )}
        </section>
      </main>
    </div>
  );
}
