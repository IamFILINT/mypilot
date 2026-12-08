/**
 * Stores user-managed credentials:
 *   - OpenAI API key (manual entry; BYOK for browser-use-agent)
 *
 * Storage layout in the OS credential store (via keytar):
 *   service = "com.mypilot.desktop.credentials"
 *   account = "default"
 *   password = JSON.stringify(Credentials)   (one entry → one prompt)
 *
 * On first load we migrate the legacy 4-entry layout
 * (com.mypilot.desktop.{anthropic, anthropic-oauth, openai, auth-mode})
 * for users upgrading from older builds. The legacy entries are deleted.
 */

import { mainLogger } from '../logger';

const CREDENTIALS_SERVICE = 'com.mypilot.desktop.credentials';
const DEFAULT_ACCOUNT = 'default';

// Legacy services — read once for migration, deleted afterwards. Exported so
// any external diagnostic code that imports them still resolves; new code
// must NOT call keytar with these.
export const API_KEY_SERVICE = 'com.mypilot.desktop.anthropic';
export const OPENAI_KEY_SERVICE = 'com.mypilot.desktop.openai';
export const OAUTH_SERVICE = 'com.mypilot.desktop.anthropic-oauth';
const AUTH_MODE_SERVICE = 'com.mypilot.desktop.auth-mode';

interface KeytarLike {
  getPassword(service: string, account: string): Promise<string | null>;
  setPassword(service: string, account: string, password: string): Promise<void>;
  deletePassword(service: string, account: string): Promise<boolean>;
}

function getKeytar(): KeytarLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('keytar') as KeytarLike;
  } catch {
    return null;
  }
}

interface Credentials {
  openaiApiKey: string | null;
}

function emptyCredentials(): Credentials {
  return { openaiApiKey: null };
}

// In-memory cache. Populated on first read; mutated by save/clear functions
// and persisted via persistCache. Lifetime = process.
let cached: Credentials | null = null;
let loadingPromise: Promise<Credentials> | null = null;

/**
 * Resolve and cache the credentials blob. Concurrent calls reuse the same
 * in-flight load so we never hit the credential store twice.
 */
async function getAll(): Promise<Credentials> {
  if (cached) return cached;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    const keytar = getKeytar();
    if (!keytar) {
      cached = emptyCredentials();
      return cached;
    }
    try {
      const blob = await keytar.getPassword(CREDENTIALS_SERVICE, DEFAULT_ACCOUNT);
      if (blob) {
        try {
          const parsed = JSON.parse(blob) as Partial<Credentials>;
          cached = {
            openaiApiKey: parsed.openaiApiKey ?? null,
          };
          return cached;
        } catch (err) {
          mainLogger.warn('authStore.parseBlob.failed', { error: (err as Error).message });
        }
      }
      // No new blob yet — try the legacy 4-entry layout. We DROP the legacy
      // anthropic-oauth blob: subscription state now comes live from
      // the Claude CLI's own credential-store entry).
      const [, apiKeyRaw, oauthRaw, openaiRaw] = await Promise.all([
        keytar.getPassword(AUTH_MODE_SERVICE, DEFAULT_ACCOUNT),
        keytar.getPassword(API_KEY_SERVICE, DEFAULT_ACCOUNT),
        keytar.getPassword(OAUTH_SERVICE, DEFAULT_ACCOUNT),
        keytar.getPassword(OPENAI_KEY_SERVICE, DEFAULT_ACCOUNT),
      ]);
      cached = {
        openaiApiKey: openaiRaw ?? null,
      };
      const hasLegacyData = apiKeyRaw !== null || oauthRaw !== null || cached.openaiApiKey !== null;
      if (hasLegacyData) {
        mainLogger.info('authStore.migration.start', {
          hasApiKey: apiKeyRaw !== null,
          hadLegacyOAuth: oauthRaw !== null,
          hasOpenAi: cached.openaiApiKey !== null,
        });
        await persistCache();
        await Promise.all([
          keytar.deletePassword(AUTH_MODE_SERVICE, DEFAULT_ACCOUNT).catch(() => false),
          keytar.deletePassword(API_KEY_SERVICE, DEFAULT_ACCOUNT).catch(() => false),
          keytar.deletePassword(OAUTH_SERVICE, DEFAULT_ACCOUNT).catch(() => false),
          keytar.deletePassword(OPENAI_KEY_SERVICE, DEFAULT_ACCOUNT).catch(() => false),
        ]);
        mainLogger.info('authStore.migration.complete');
      }
      return cached;
    } catch (err) {
      mainLogger.warn('authStore.getAll.failed', { error: (err as Error).message });
      cached = emptyCredentials();
      return cached;
    }
  })();
  try {
    return await loadingPromise;
  } finally {
    loadingPromise = null;
  }
}

async function persistCache(): Promise<void> {
  if (!cached) return;
  const keytar = getKeytar();
  if (!keytar) return;
  try {
    await keytar.setPassword(CREDENTIALS_SERVICE, DEFAULT_ACCOUNT, JSON.stringify(cached));
  } catch (err) {
    mainLogger.warn('authStore.persist.failed', { error: (err as Error).message });
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function saveOpenAIKey(key: string): Promise<void> {
  const c = await getAll();
  c.openaiApiKey = key;
  await persistCache();
  mainLogger.info('authStore.saveOpenAIKey.ok');
}

export async function loadOpenAIKey(): Promise<string | null> {
  return (await getAll()).openaiApiKey;
}

export async function deleteOpenAIKey(): Promise<void> {
  const c = await getAll();
  c.openaiApiKey = null;
  await persistCache();
  mainLogger.info('authStore.deleteOpenAIKey.ok');
}

export interface CredentialStatus {
  openai: { present: boolean; masked?: string };
}

function maskKey(key: string): string {
  if (key.length <= 8) return '****';
  return `...${key.slice(-4)}`;
}

export async function getCredentialStatus(): Promise<CredentialStatus> {
  const c = await getAll();
  const openai: CredentialStatus['openai'] = c.openaiApiKey
    ? { present: true, masked: maskKey(c.openaiApiKey) }
    : { present: false };
  return { openai };
}