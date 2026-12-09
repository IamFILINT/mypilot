/**
 * Built-in LLM endpoint defaults for the MyPilot Agent engine.
 *
 * The app ships preconfigured against a public, free, OpenAI-compatible
 * gateway so the agent works out of the box with no sign-up and no
 * subscription. Every value here can be overridden at runtime:
 *
 *   - Settings → Connections lets the user swap in their own API key.
 *   - `BU_LLM_BASE_URL` / `BU_MODEL` / `BU_LLM_API_KEY` environment
 *     variables win over everything (used by packaging and CI).
 *
 * The credentials below are intentionally public — they are shared by
 * every install of the app and carry no user data. A user-supplied key
 * is always preferred when present.
 */

// Non-secret values are re-exported from shared/ so the renderer can display
// the same endpoint/model without duplicating literals. The public API key
// stays main-process-only to avoid shipping it in the renderer bundle.
export { DEFAULT_LLM_BASE_URL, DEFAULT_LLM_MODEL } from '../../../../shared/llmDefaults';

/**
 * Public API key for the default gateway. This is a shared, non-secret
 * default; prefer a user-supplied key whenever one is configured.
 */
export const DEFAULT_LLM_API_KEY = 'sk-d73b3306a00d1a4e-vq38yq-47ab9f02';

/** Max agent steps per run before the sidecar stops. */
export const DEFAULT_MAX_STEPS = 50;

/** Default window title / display name of the only engine. */
export const ENGINE_DISPLAY_NAME = 'MyPilot Agent';