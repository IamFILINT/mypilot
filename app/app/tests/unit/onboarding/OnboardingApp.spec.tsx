// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnboardingApp } from '../../../src/renderer/onboarding/OnboardingApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface TestOnboardingApi {
  saveOpenAIKey: ReturnType<typeof vi.fn>;
  testOpenAIKey: ReturnType<typeof vi.fn>;
  requestNotifications: ReturnType<typeof vi.fn>;
  setTelemetryConsent: ReturnType<typeof vi.fn>;
  complete: ReturnType<typeof vi.fn>;
  getState: ReturnType<typeof vi.fn>;
  setStep: ReturnType<typeof vi.fn>;
  [key: string]: unknown;
}

function installOnboardingApi(overrides: Partial<TestOnboardingApi> = {}): TestOnboardingApi {
  const api: TestOnboardingApi = {
    saveOpenAIKey: vi.fn(async () => undefined),
    testOpenAIKey: vi.fn(async () => ({ success: true })),
    requestNotifications: vi.fn(async () => ({ supported: true })),
    setTelemetryConsent: vi.fn(async (telemetry: boolean) => ({
      telemetry,
      telemetryUpdatedAt: null,
      version: 1,
    })),
    complete: vi.fn(async () => undefined),
    getState: vi.fn(async () => ({ lastStep: null })),
    setStep: vi.fn(async () => undefined),
    getConsent: vi.fn(async () => ({ telemetry: false, telemetryUpdatedAt: null, version: 1 })),
    getPlatform: vi.fn(async () => 'darwin'),
    platform: 'darwin',
    listenShortcut: vi.fn(async () => ({ ok: true, accelerator: 'CommandOrControl+Alt+Space' })),
    setShortcut: vi.fn(async (accelerator: string) => ({ ok: true, accelerator })),
    triggerShortcut: vi.fn(async () => ({ ok: true })),
    onShortcutActivated: vi.fn(() => () => undefined),
    onTaskSubmitted: vi.fn(() => () => undefined),
    onPillShown: vi.fn(() => () => undefined),
    onPillHidden: vi.fn(() => () => undefined),
    capture: vi.fn(),
    openExternal: vi.fn(async () => ({ opened: true })),
    ...overrides,
  };

  Object.defineProperty(window, 'onboardingAPI', {
    configurable: true,
    value: api,
  });

  return api;
}

function renderOnboarding(): { container: HTMLDivElement; root: Root } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<OnboardingApp />);
  });
  return { container, root };
}

async function flush(times = 6): Promise<void> {
  await act(async () => {
    for (let i = 0; i < times; i++) await Promise.resolve();
  });
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button')).find((candidate) => (
    candidate.textContent?.includes(text)
  ));
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button: ${text}`);
  return button;
}

describe('OnboardingApp simplified BYOK flow', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows the intro step by default', async () => {
    installOnboardingApi();
    const { container, root } = renderOnboarding();
    await flush();

    expect(container.textContent).toContain('MyPilot');
    expect(container.textContent).toContain('Run AI agents that browse the web');
    expect(buttonByText(container, 'Get started')).toBeTruthy();
    act(() => root.unmount());
  });

  it('moves to apikey when Get started is clicked', async () => {
    installOnboardingApi();
    const { container, root } = renderOnboarding();
    await flush();

    act(() => { buttonByText(container, 'Get started').click(); });
    await flush();

    expect(container.textContent).toContain('Connect your AI');
    expect(container.textContent).toContain('shared public endpoint');
    expect(container.textContent).toContain('Using shared endpoint');
    expect(container.textContent).toContain('Or bring your own key (optional)');
    expect(buttonByText(container, 'Continue').disabled).toBe(false);
    expect(buttonByText(container, 'Test Key').disabled).toBe(true);
    act(() => root.unmount());
  });

  it('continues without a key when the user skips BYOK', async () => {
    const api = installOnboardingApi();
    const { container, root } = renderOnboarding();
    await flush();

    act(() => { buttonByText(container, 'Get started').click(); });
    await flush();

    act(() => { buttonByText(container, 'Continue').click(); });
    await flush();

    expect(api.saveOpenAIKey).not.toHaveBeenCalled();
    expect(api.capture).toHaveBeenCalledWith('onboarding_provider_selected', { provider: 'shared-default' });
    expect(container.textContent).toContain('Preferences');
    act(() => root.unmount());
  });

  it('tests and saves the OpenAI key, then moves to notifications', async () => {
    const api = installOnboardingApi();
    const { container, root } = renderOnboarding();
    await flush();

    act(() => { buttonByText(container, 'Get started').click(); });
    await flush();

    const input = container.querySelector<HTMLInputElement>('.apikey-input');
    if (!input) throw new Error('Missing API key input');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'sk-test-key-1234');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();

    act(() => { buttonByText(container, 'Test Key').click(); });
    await flush();
    await flush();

    expect(api.testOpenAIKey).toHaveBeenCalledWith('sk-test-key-1234');
    expect(container.textContent).toContain('API key is valid');

    act(() => { buttonByText(container, 'Save & Continue').click(); });
    await flush();

    expect(api.saveOpenAIKey).toHaveBeenCalledWith('sk-test-key-1234');
    expect(api.capture).toHaveBeenCalledWith('onboarding_provider_selected', { provider: 'openai-key' });
    expect(container.textContent).toContain('Preferences');
    act(() => root.unmount());
  });

  it('shows an error toast when testing an invalid key', async () => {
    installOnboardingApi({
      testOpenAIKey: vi.fn(async () => ({ success: false, error: 'Invalid OpenAI key' })),
    });
    const { container, root } = renderOnboarding();
    await flush();

    act(() => { buttonByText(container, 'Get started').click(); });
    await flush();

    const input = container.querySelector<HTMLInputElement>('.apikey-input');
    if (!input) throw new Error('Missing API key input');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'sk-bad-key');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();

    act(() => { buttonByText(container, 'Test Key').click(); });
    await flush();
    await flush();

    expect(container.textContent).toContain('Invalid OpenAI key');
    act(() => root.unmount());
  });

  it('continues from notifications to shortcut and saves telemetry consent', async () => {
    const api = installOnboardingApi({
      getState: vi.fn(async () => ({ lastStep: 'notifications' })),
    });
    const { container, root } = renderOnboarding();
    await flush();

    expect(container.textContent).toContain('Preferences');
    act(() => { buttonByText(container, 'Enable').click(); });
    await flush();
    expect(api.requestNotifications).toHaveBeenCalled();

    act(() => { buttonByText(container, 'Continue').click(); });
    await flush();

    expect(api.setTelemetryConsent).toHaveBeenCalledWith(false);
    expect(container.textContent).toContain('Set up your global shortcut');
    act(() => root.unmount());
  });

  it('finishes onboarding from the shortcut step', async () => {
    const api = installOnboardingApi({
      getState: vi.fn(async () => ({ lastStep: 'shortcut' })),
    });
    const { container, root } = renderOnboarding();
    await flush();

    act(() => { buttonByText(container, 'Skip').click(); });
    await flush();

    expect(api.complete).toHaveBeenCalledWith({ initialHubView: 'dashboard' });
    act(() => root.unmount());
  });

  it('persists step changes after hydration', async () => {
    const api = installOnboardingApi();
    const { container, root } = renderOnboarding();
    await flush();

    expect(api.setStep).toHaveBeenCalledWith('intro');
    act(() => { buttonByText(container, 'Get started').click(); });
    await flush();
    expect(api.setStep).toHaveBeenLastCalledWith('apikey');
    act(() => root.unmount());
  });
});