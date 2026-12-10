import {
  OfflineTranslateModelManager,
  OfflineTranslationPipeline
} from "../../lib/llm/offline/index";
import {
  registerOfflineTranslateProvider,
  type OfflineTranslateProvider
} from "./hybrid-client";

export const offlineTranslateManager = new OfflineTranslateModelManager();

export const offlineTranslationPipeline = new OfflineTranslationPipeline({
  modelTranslator: offlineTranslateManager.getTranslator()
});

export function createOfflineTranslateProvider(
  pipeline: OfflineTranslationPipeline = offlineTranslationPipeline
): OfflineTranslateProvider {
  return {
    id: "offline-pipeline",
    // Layer 1 (Singlish transliteration + Sri Lanka phrasebook) is always ready offline
    isReady: () => true,
    translateAndSuggest: (params) => pipeline.translateAndSuggest(params),
    toSinhala: (params) => pipeline.toSinhala(params)
  };
}

let initialized = false;

export function initOfflineTranslateProvider(): void {
  if (initialized) return;
  initialized = true;
  registerOfflineTranslateProvider(createOfflineTranslateProvider());
}
