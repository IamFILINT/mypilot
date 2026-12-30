// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectionsPane } from '../../../src/renderer/hub/ConnectionsPane';
import { ToastProvider } from '../../../src/renderer/components/base/Toast';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface OpenAiStatus {
  present: boolean;
  masked?: string;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
}

function installElectronApi(overrides?: {
  initialStatus?: OpenAiStatus;
  testResult?: { success?: boolean; error?: string };
  saveError?: string;
  testError?: string;
  deleteError?: string;
}): {
  getStatus: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  test: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
} {
  let currentStatus: OpenAiStatus = overrides?.initialStatus ?? { present: false };
  const getStatus = vi.fn(async () => currentStatus);
  const save = vi.fn(async (key: string) => {
    if (overrides?.saveError) throw new Error(overrides.saveError);
    currentStatus = { present: true, masked: `sk-****${key.slice(-4)}` };
    return { success: true };
  });
  const test = vi.fn(async () => {
    if (overrides?.testError) throw new Error(overrides.testError);
    if (overrides?.testResult) return overrides.testResult;
    return { success: true };
  });
  const deleteKey = vi.fn(async () => {
    if (overrides?.deleteError) throw new Error(overrides.deleteError);
    currentStatus = { present: false };
    return { success: true };
  });

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: {
      chromeImport: {
        detectProfiles: vi.fn(async () => []),
        importCookies: vi.fn(async () => ({ ok: true })),
        listCookies: vi.fn(async () => []),
        getSyncs: vi.fn(async () => ({})),
      },
      settings: {
        openaiKey: {
          getStatus,
          save,
          test,
          delete: deleteKey,
        },
      },
    },
  });

  return { getStatus, save, test, delete: deleteKey };
}

function renderConnectionsPane(): { container: HTMLDivElement; root: Root } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ToastProvider>
        <ConnectionsPane />
      </ToastProvider>,
    );
  });
  return { container, root };
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button')).find((candidate) => (
    candidate.textContent?.includes(text)
  ));
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button: ${text}`);
  return button;
}

describe('ConnectionsPane (shared default + optional BYOK)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the shared endpoint as the default, and optional BYOK when no key is stored', async () => {
    installElectronApi();
    const { container, root } = renderConnectionsPane();
    await flush();

    expect(container.textContent).toContain('AI connection');
    expect(container.textContent).toContain('shared public endpoint');
    expect(container.textContent).toContain('llm.leoguard.ir/v1 · combo/auto-general');
    expect(container.textContent).toContain('Your API key (optional)');
    expect(buttonByText(container, 'Add API key')).toBeTruthy();
    expect(container.querySelector('.conn-card__dot--connected')).not.toBeNull();

    act(() => root.unmount());
  });

  it('shows the masked key when a user key is stored', async () => {
    installElectronApi({ initialStatus: { present: true, masked: 'sk-****1234' } });
    const { container, root } = renderConnectionsPane();
    await flush();

    expect(container.textContent).toContain('sk-****1234');
    expect(buttonByText(container, 'Change key')).toBeTruthy();
    expect(buttonByText(container, 'Remove')).toBeTruthy();
    expect(container.querySelector('.conn-card__dot--connected')).not.toBeNull();

    act(() => root.unmount());
  });

  it('tests and saves a draft key successfully', async () => {
    installElectronApi();
    const { container, root } = renderConnectionsPane();
    await flush();

    act(() => { buttonByText(container, 'Add API key').click(); });
    await flush();

    const input = container.querySelector<HTMLInputElement>('.apikey-input');
    if (!input) throw new Error('Missing input');
    act(() => {
      setInputValue(input, 'sk-test-key-1234');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();

    act(() => { buttonByText(container, 'Test key').click(); });
    await flush();
    await flush();

    act(() => { buttonByText(container, 'Save').click(); });
    await flush();

    const electronSettings = (window as never as { electronAPI: { settings: { openaiKey: { save: ReturnType<typeof vi.fn> } } } }).electronAPI.settings.openaiKey;
    expect(electronSettings.save).toHaveBeenCalledWith('sk-test-key-1234');
    expect(container.textContent).toContain('sk-****1234');

    act(() => root.unmount());
  });

  it('shows an error when testing an invalid key', async () => {
    installElectronApi({ testResult: { success: false, error: 'Invalid OpenAI key' } });
    const { container, root } = renderConnectionsPane();
    await flush();

    act(() => { buttonByText(container, 'Add API key').click(); });
    await flush();

    const input = container.querySelector<HTMLInputElement>('.apikey-input');
    if (!input) throw new Error('Missing input');
    act(() => {
      setInputValue(input, 'sk-bad-key');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();

    act(() => { buttonByText(container, 'Test key').click(); });
    await flush();
    await flush();

    expect(container.textContent).toContain('Invalid OpenAI key');

    act(() => root.unmount());
  });

  it('removes a stored key', async () => {
    installElectronApi({ initialStatus: { present: true, masked: 'sk-****1234' } });
    const { container, root } = renderConnectionsPane();
    await flush();

    act(() => { buttonByText(container, 'Remove').click(); });
    await flush();

    const electronSettings = (window as never as { electronAPI: { settings: { openaiKey: { delete: ReturnType<typeof vi.fn> } } } }).electronAPI.settings.openaiKey;
    expect(electronSettings.delete).toHaveBeenCalled();
    expect(buttonByText(container, 'Add API key')).toBeTruthy();

    act(() => root.unmount());
  });

  it('disables test and save while the draft key is empty', async () => {
    installElectronApi();
    const { container, root } = renderConnectionsPane();
    await flush();

    act(() => { buttonByText(container, 'Add API key').click(); });
    await flush();

    expect(buttonByText(container, 'Test key').disabled).toBe(true);
    expect(buttonByText(container, 'Save').disabled).toBe(true);

    const input = container.querySelector<HTMLInputElement>('.apikey-input');
    if (!input) throw new Error('Missing input');
    act(() => {
      setInputValue(input, 'sk-something');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();

    expect(buttonByText(container, 'Test key').disabled).toBe(false);
    expect(buttonByText(container, 'Save').disabled).toBe(false);

    act(() => root.unmount());
  });

  it('renders the browser cookie sync section', async () => {
    installElectronApi();
    const { container, root } = renderConnectionsPane();
    await flush();

    expect(container.textContent).toContain('Browser cookie sync');
    expect(container.textContent).toContain('Import cookies so agents can browse as you');

    act(() => root.unmount());
  });
});