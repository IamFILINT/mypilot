import Module from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const keytarMocks = vi.hoisted(() => ({
  getPassword: vi.fn(),
  setPassword: vi.fn(async () => undefined),
  deletePassword: vi.fn(async () => false),
}));

vi.mock('../../../src/main/logger', () => ({
  mainLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const originalRequire = Module.prototype.require;

describe('authStore OpenAI key management', () => {
  afterEach(() => {
    Module.prototype.require = originalRequire;
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('saves and loads an OpenAI API key via keytar', async () => {
    vi.resetModules();
    Module.prototype.require = function patchedRequire(this: NodeJS.Module, id: string) {
      if (id === 'keytar') return keytarMocks;
      return originalRequire.call(this, id);
    };

    keytarMocks.getPassword.mockResolvedValue(null);

    const authStore = await import('../../../src/main/identity/authStore');

    await authStore.saveOpenAIKey('sk-test-key-1234');

    expect(keytarMocks.setPassword).toHaveBeenCalledWith(
      'com.mypilot.desktop.credentials',
      'default',
      expect.stringContaining('sk-test-key-1234'),
    );

    keytarMocks.getPassword.mockResolvedValue(
      JSON.stringify({ openaiApiKey: 'sk-test-key-1234' }),
    );

    const loaded = await authStore.loadOpenAIKey();
    expect(loaded).toBe('sk-test-key-1234');
  });

  it('deletes a stored OpenAI API key', async () => {
    vi.resetModules();
    Module.prototype.require = function patchedRequire(this: NodeJS.Module, id: string) {
      if (id === 'keytar') return keytarMocks;
      return originalRequire.call(this, id);
    };

    keytarMocks.getPassword.mockResolvedValue(
      JSON.stringify({ openaiApiKey: 'sk-old-key' }),
    );

    const authStore = await import('../../../src/main/identity/authStore');

    await authStore.deleteOpenAIKey();

    const status = await authStore.getCredentialStatus();
    expect(status.openai.present).toBe(false);
  });

  it('returns masked credential status when a key is stored', async () => {
    vi.resetModules();
    Module.prototype.require = function patchedRequire(this: NodeJS.Module, id: string) {
      if (id === 'keytar') return keytarMocks;
      return originalRequire.call(this, id);
    };

    keytarMocks.getPassword.mockResolvedValue(
      JSON.stringify({ openaiApiKey: 'sk-test-key-1234' }),
    );

    const authStore = await import('../../../src/main/identity/authStore');
    const status = await authStore.getCredentialStatus();

    expect(status.openai.present).toBe(true);
    expect(status.openai.masked).toBe('...1234');
  });
});