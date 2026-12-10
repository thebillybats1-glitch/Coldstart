import React, { useState } from "react";
import { ArrowLeft, MessageSquare, Plus, Trash2 } from "lucide-react";
import type { Conversation, PresetId } from "../../shared/types";
import { CONVERSATION_PRESETS } from "../lib/presets";

interface HistoryScreenProps {
  conversations: Conversation[];
  activeId: string;
  onSelectConversation: (id: string) => void;
  onCreateConversation: (
    title: string,
    note: string,
    presetId?: PresetId
  ) => void;
  onDeleteConversation: (id: string) => void;
  onBack: () => void;
}

export function HistoryScreen({
  conversations,
  activeId,
  onSelectConversation,
  onCreateConversation,
  onDeleteConversation,
  onBack
}: HistoryScreenProps) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [selectedPresetId, setSelectedPresetId] = useState<PresetId | undefined>(
    undefined
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateConversation(
      title.trim() || "New Conversation",
      note.trim(),
      selectedPresetId
    );
    setTitle("");
    setNote("");
    setSelectedPresetId(undefined);
  };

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
        <h1 className="text-base font-semibold text-stone-900">Conversations</h1>
        <div className="w-11" />
      </header>

      <main className="flex-1 space-y-5 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {/* New Conversation Form */}
        <form
          onSubmit={handleCreate}
          className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs"
        >
          <h2 className="text-sm font-semibold text-stone-900">
            Start New Conversation
          </h2>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g. Tuk-tuk to Fort)"
            className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              if (!e.target.value.trim()) {
                setSelectedPresetId(undefined);
              }
            }}
            placeholder="Optional context note (helps translation accuracy)"
            className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm focus:border-teal-600 focus:outline-none"
          />
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-stone-500">
              Scenario presets (sets context + starter reply chips)
            </p>
            <div className="flex flex-wrap gap-1.5">
              {CONVERSATION_PRESETS.map((preset) => {
                const isSelected = selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      if (!title.trim() || selectedPresetId !== undefined) {
                        setTitle(preset.title);
                      }
                      setNote(preset.note);
                      setSelectedPresetId(preset.id);
                    }}
                    className={`min-h-9 rounded-full border px-3 text-xs font-medium transition ${
                      isSelected
                        ? "border-teal-700 bg-teal-700 text-white"
                        : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100"
                    }`}
                  >
                    + {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
          <button
            type="submit"
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            <span>New Conversation</span>
          </button>
        </form>

        {/* Saved Conversations */}
        <div className="space-y-2">
          <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-stone-500">
            History ({conversations.length})
          </h2>

          {conversations.map((conv) => {
            const isActive = conv.id === activeId;
            const isConfirming = confirmDeleteId === conv.id;

            return (
              <div
                key={conv.id}
                className={`flex items-center gap-2 rounded-2xl border p-2 ${
                  isActive
                    ? "border-teal-500 bg-teal-50/60"
                    : "border-stone-200 bg-white"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className="flex min-h-12 flex-1 items-center gap-3 rounded-xl px-2 text-left"
                >
                  <MessageSquare className="h-5 w-5 shrink-0 text-teal-700" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-stone-900">
                      {conv.title}
                    </p>
                    <p className="truncate text-xs text-stone-500">
                      {conv.turns.length} turn{conv.turns.length === 1 ? "" : "s"}
                      {conv.note ? ` · ${conv.note}` : ""}
                    </p>
                  </div>
                </button>

                {isConfirming ? (
                  <div className="flex items-center gap-1 pr-1">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        onDeleteConversation(conv.id);
                      }}
                      className="min-h-11 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-11 rounded-xl bg-stone-100 px-2.5 text-xs font-medium text-stone-700"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(conv.id)}
                    aria-label={`Delete ${conv.title}`}
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-5 w-5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
