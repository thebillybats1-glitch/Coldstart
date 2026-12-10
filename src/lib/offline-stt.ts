import {
  NativeWhisperAdapter,
  OfflineSttModelManager
} from "../../lib/stt/native-whisper";
import type { TranscribeResponse } from "../../shared/types";
import {
  registerOfflineSttProvider,
  type OfflineSttProvider
} from "./hybrid-client";

export const offlineSttManager = new OfflineSttModelManager();

export function createNativeOfflineSttProvider(
  adapter: NativeWhisperAdapter = offlineSttManager.getAdapter()
): OfflineSttProvider {
  return {
    id: adapter.id,
    isReady: () => adapter.isReady(),
    transcribe: async (audio, mimeType, opts): Promise<TranscribeResponse> => {
      const res = await adapter.transcribe(audio, mimeType, {
        languageHint: opts?.languageHint
      });
      return {
        text: res.text,
        confidence: res.confidence,
        engine: adapter.id,
        latencyMs: res.latencyMs
      };
    }
  };
}

let initialized = false;

export function initOfflineSttProvider(): void {
  if (initialized) return;
  initialized = true;
  registerOfflineSttProvider(createNativeOfflineSttProvider());
}
