// Non-secret LLM defaults shared by the main process and renderer.
// The deliberately public API key lives only in main-process defaults so it is
// never bundled into renderer code or displayed in the UI.
export const DEFAULT_LLM_BASE_URL = 'https://llm.leoguard.ir/v1';
export const DEFAULT_LLM_MODEL = 'freeauto';