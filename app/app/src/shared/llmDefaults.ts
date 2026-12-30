// Non-secret LLM defaults shared by the main process and renderer.
// The deliberately public API key lives only in main-process defaults so it is
// never bundled into renderer code or displayed in the UI.
export const DEFAULT_LLM_BASE_URL = 'https://llm.leoguard.ir/v1';
// The gateway's own auto-routing combo, which is always served by the
// shared endpoint. The sidecar still falls back to a client-side chain of
// direct models if this alias errors. Override with BU_MODEL to pin a
// concrete gateway model.
export const DEFAULT_LLM_MODEL = 'combo/auto-general';