import React, { useState } from "react";
import { ArrowLeft, CheckCircle2, Lock, Trash2 } from "lucide-react";
import type {
  AppSettings,
  HealthResponse,
  ReplyRegister,
  TextSize
} from "../../shared/types";

interface SettingsScreenProps {
  settings: AppSettings;
  health: HealthResponse | null;
  onUpdateSettings: (next: AppSettings) => void;
  onClearAllData: () => void;
  onBack: () => void;
}

const TEXT_SIZES: readonly TextSize[] = ["S", "M", "L"];
const REGISTERS: readonly ReplyRegister[] = ["casual", "polite", "formal"];

export function SettingsScreen({
  settings,
  health,
  onUpdateSettings,
  onClearAllData,
  onBack
}: SettingsScreenProps) {
  const [confirmClear, setConfirmClear] = useState(false);

  const update = (patch: Partial<AppSettings>) => {
    onUpdateSettings({ ...settings, ...patch });
  };

  const engines = health?.availableEngines ?? [];

  return (
    <div className="flex h-full flex-col bg-stone-50">
      <header className="flex items-center justify-between border-b border-stone-200 bg-white px-3 py-2.5">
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

      <main className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Backend Status */}
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <CheckCircle2
              className={`h-4 w-4 ${health?.ok ? "text-teal-700" : "text-amber-600"}`}
            />
            <span>Backend Status</span>
          </div>
          {health ? (
            <div className="text-xs text-stone-600 space-y-1">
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
