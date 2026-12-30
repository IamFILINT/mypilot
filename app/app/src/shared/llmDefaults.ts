// Non-secret LLM defaults shared by the main process and renderer.
// The deliberately public API key lives only in main-process defaults so it is
// never bundled into renderer code or displayed in the UI.
export const DEFAULT_LLM_BASE_URL = 'https://llm.leoguard.ir/v1';
// MyPilot's own client-side fallback combo (implemented in the sidecar;
// tries the tested working direct models in order until one answers).
// Override with BU_MODEL to pin a concrete gateway model.
export const DEFAULT_LLM_MODEL = 'mypilot/auto';