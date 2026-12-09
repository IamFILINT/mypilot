import { ipcMain } from 'electron';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../src/main/logger', () => ({
  mainLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const authStoreMocks = vi.hoisted(() => ({
  saveOpenAIKey: vi.fn(async () => undefined),
  deleteOpenAIKey: vi.fn(async () => undefined),
  getCredentialStatus: vi.fn(),
}));

vi.mock('../../../src/main/identity/authStore', () => ({
  saveOpenAIKey: authStoreMocks.saveOpenAIKey,
  deleteOpenAIKey: authStoreMocks.deleteOpenAIKey,
  getCredentialStatus: authStoreMocks.getCredentialStatus,
}));

const ipcMocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
      ipcMocks.handlers.set(channel, handler);
    }),
  },
}));

describe('apiKeyIpc OpenAI key management', () => {
  beforeEach(() => {
    ipcMocks.handlers.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers all OpenAI key handlers', async () => {
    const { registerApiKeyHandlers } = await import('../../../src/main/settings/apiKeyIpc');
    registerApiKeyHandlers();

    expect(ipcMocks.handlers.has('settings:openai-key:get-status')).toBe(true);
    expect(ipcMocks.handlers.has('settings:openai-key:save')).toBe(true);
    expect(ipcMocks.handlers.has('settings:openai-key:test')).toBe(true);
    expect(ipcMocks.handlers.has('settings:openai-key:delete')).toBe(true);
  });

  it('returns present status when a key is stored', async () => {
    authStoreMocks.getCredentialStatus.mockResolvedValue({
      openai: { present: true, masked: '...1234' },
    });
    const { registerApiKeyHandlers } = await import('../../../src/main/settings/apiKeyIpc');
    registerApiKeyHandlers();

    const handler = ipcMocks.handlers.get('settings:openai-key:get-status')!;
    const result = await handler();

    expect(result).toEqual({ present: true, masked: '...1234' });
  });

  it('saves a validated key', async () => {
    const { registerApiKeyHandlers } = await import('../../../src/main/settings/apiKeyIpc');
    registerApiKeyHandlers();

    const handler = ipcMocks.handlers.get('settings:openai-key:save')!;
    await handler({}, 'sk-new-key-5678');

    expect(authStoreMocks.saveOpenAIKey).toHaveBeenCalledWith('sk-new-key-5678');
  });

  it('deletes the stored key', async () => {
    const { registerApiKeyHandlers } = await import('../../../src/main/settings/apiKeyIpc');
    registerApiKeyHandlers();

    const handler = ipcMocks.handlers.get('settings:openai-key:delete')!;
    await handler();

    expect(authStoreMocks.deleteOpenAIKey).toHaveBeenCalled();
  });
});