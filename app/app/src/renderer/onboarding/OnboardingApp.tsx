import React, { useState, useEffect, useCallback, useRef } from 'react';
import introImage from './intro.png';
import {
  acceleratorToDisplayParts,
  defaultGlobalCmdbarAccelerator,
  keyboardEventToShortcut,
  normalizeShortcutPlatform,
  rendererToAccelerator,
} from '../../shared/hotkeys';
import { DEFAULT_LLM_BASE_URL, DEFAULT_LLM_MODEL } from '../../shared/llmDefaults';

interface OnboardingWindowAPI {
  saveOpenAIKey: (key: string) => Promise<void>;
  testOpenAIKey: (key: string) => Promise<{ success: boolean; error?: string }>;
  requestNotifications: () => Promise<{ supported: boolean }>;
  platform: string;
  getPlatform: () => Promise<string>;
  listenShortcut: () => Promise<{ ok: boolean; accelerator: string }>;
  setShortcut: (accelerator: string) => Promise<{ ok: boolean; accelerator: string }>;
  triggerShortcut: () => Promise<{ ok: boolean }>;
  onShortcutActivated: (cb: () => void) => () => void;
  onTaskSubmitted: (cb: () => void) => () => void;
  onPillShown: (cb: () => void) => () => void;
  onPillHidden: (cb: () => void) => () => void;
  getConsent: () => Promise<{ telemetry: boolean; telemetryUpdatedAt: string | null; version: number }>;
  setTelemetryConsent: (optedIn: boolean) => Promise<{ telemetry: boolean; telemetryUpdatedAt: string | null; version: number }>;
  capture: (name: string, props?: Record<string, string | number | boolean>) => void;
  complete: (opts?: { initialHubView?: 'dashboard' | 'grid' | 'list' }) => Promise<void>;
  getState: () => Promise<{ lastStep: string | null }>;
  setStep: (step: string) => Promise<void>;
  openExternal: (url: string) => Promise<{ opened: boolean }>;
}

declare global {
  interface Window {
    onboardingAPI: OnboardingWindowAPI;
  }
}

type Step = 'intro' | 'apikey' | 'notifications' | 'shortcut';

function buildAccelerator(e: KeyboardEvent, platform: string): string | null {
  const shortcut = keyboardEventToShortcut(e, platform);
  if (!shortcut || (!e.metaKey && !e.ctrlKey && !e.altKey)) return null;
  return rendererToAccelerator(shortcut, platform);
}

function acceleratorsMatch(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function PreferencesStep({
  onContinue,
  onBack,
}: {
  onContinue: () => void;
  onBack: () => void;
}) {
  const [requested, setRequested] = useState(false);
  const [supported, setSupported] = useState(true);
  const [telemetryOptIn, setTelemetryOptIn] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleEnable = useCallback(async () => {
    try {
      const res = await window.onboardingAPI.requestNotifications();
      setSupported(res.supported);
      setRequested(true);
    } catch (err) {
      console.error('[onboarding] requestNotifications failed', err);
      setRequested(true);
    }
  }, []);

  const handleContinue = useCallback(async () => {
    setSaving(true);
    try {
      await window.onboardingAPI.setTelemetryConsent(telemetryOptIn);
    } catch (err) {
      console.error('[onboarding] setTelemetryConsent failed', err);
    } finally {
      setSaving(false);
      onContinue();
    }
  }, [telemetryOptIn, onContinue]);

  const handlePrivacyLink = useCallback(() => {
    window.onboardingAPI.openExternal?.('https://mypilot.ir/privacy');
  }, []);

  return (
    <div className="step-panel">
      <h1 className="step-title">Preferences</h1>
      <p className="step-subtitle">
        A couple of defaults you can change anytime in Settings.
      </p>

      <div className="pref-row">
        <div className="pref-row-body">
          <div className="pref-row-title">Notifications</div>
          <div className="pref-row-desc">
            Get alerts when agents finish tasks, get stuck, or need your input.
          </div>
          {requested && supported && (
            <p className="notif-status">
              Check the system dialog to allow notifications.
            </p>
          )}
          {requested && !supported && (
            <p className="notif-status notif-status-error">
              Notifications aren&rsquo;t supported in this environment.
            </p>
          )}
        </div>
        <button
          className="btn btn-secondary pref-row-action"
          onClick={handleEnable}
          disabled={requested}
        >
          {requested ? 'Requested' : 'Enable'}
        </button>
      </div>

      <label className="pref-row pref-row-toggle">
        <input
          type="checkbox"
          checked={telemetryOptIn}
          onChange={(e) => setTelemetryOptIn(e.target.checked)}
        />
        <div className="pref-row-body">
          <div className="pref-row-title">Allow telemetry to help us make this app better</div>
          <div className="pref-row-desc">
            Anonymous usage only — no prompts, credentials, or file contents.{' '}
            <a
              href="#"
              onClick={(e) => { e.preventDefault(); handlePrivacyLink(); }}
            >
              Learn more
            </a>
          </div>
        </div>
      </label>

      <div className="apikey-actions">
        <button className="btn btn-primary" onClick={handleContinue} disabled={saving}>
          {saving ? 'Saving…' : 'Continue'}
        </button>
      </div>

      <div className="step-subactions">
        <button className="back-btn" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}

const VALID_STEPS: readonly Step[] = ['intro', 'apikey', 'notifications', 'shortcut'];

export function OnboardingApp() {
  const [step, setStep] = useState<Step>('intro');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    window.onboardingAPI.getState?.().then((state) => {
      if (cancelled) return;
      const candidate = state?.lastStep;
      if (candidate && (VALID_STEPS as readonly string[]).includes(candidate)) {
        setStep(candidate as Step);
      }
      setHydrated(true);
    }).catch(() => { setHydrated(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.onboardingAPI.setStep?.(step).catch(() => { /* best-effort */ });
  }, [step, hydrated]);

  useEffect(() => {
    window.onboardingAPI.capture?.('onboarding_started');
  }, []);

  useEffect(() => {
    window.onboardingAPI.capture?.('onboarding_step_viewed', { step });
  }, [step]);

  const [openaiKey, setOpenaiKey] = useState('');
  const [showOpenaiKey, setShowOpenaiKey] = useState(false);
  const [openaiTesting, setOpenaiTesting] = useState(false);
  const [openaiTestResult, setOpenaiTestResult] = useState<{ success: boolean; error?: string } | null>(null);

  const handleTestOpenaiKey = useCallback(async () => {
    if (!openaiKey.trim()) return;
    setOpenaiTesting(true);
    setOpenaiTestResult(null);
    try {
      const result = await window.onboardingAPI.testOpenAIKey(openaiKey.trim());
      setOpenaiTestResult(result);
    } catch (err) {
      setOpenaiTestResult({ success: false, error: (err as Error).message });
    } finally {
      setOpenaiTesting(false);
    }
  }, [openaiKey]);

  useEffect(() => {
    if (!openaiTestResult) return;
    const t = setTimeout(() => setOpenaiTestResult(null), 3500);
    return () => clearTimeout(t);
  }, [openaiTestResult]);

  const [stepSaving, setStepSaving] = useState(false);
  const handleStepSaveAndContinue = useCallback(async () => {
    const key = openaiKey.trim();
    setStepSaving(true);
    try {
      if (key) {
        await window.onboardingAPI.saveOpenAIKey(key);
        window.onboardingAPI.capture?.('onboarding_provider_selected', { provider: 'openai-key' });
      } else {
        // No key: the main-process adapter falls back to the built-in shared
        // public endpoint, so setup can finish with no credential at all.
        window.onboardingAPI.capture?.('onboarding_provider_selected', { provider: 'shared-default' });
      }
      setStep('notifications');
    } catch (err) {
      console.error('[onboarding] handleStepSaveAndContinue threw', err);
    } finally {
      setStepSaving(false);
    }
  }, [openaiKey]);

  const handleFinish = useCallback(async () => {
    window.onboardingAPI.capture?.('onboarding_completed');
    try {
      await window.onboardingAPI.complete({ initialHubView: 'dashboard' });
    } catch (err) {
      console.error('[onboarding] complete failed', err);
    }
  }, []);

  // Shortcut step: register the current shortcut, listen for activation + task submission
  const [accelerator, setAccelerator] = useState<string>(() => defaultGlobalCmdbarAccelerator(window.onboardingAPI.platform));
  const [recording, setRecording] = useState(false);
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [, setShortcutActivated] = useState(false);
  const [pillOpen, setPillOpen] = useState(false);
  const [platform, setPlatform] = useState(() => normalizeShortcutPlatform(window.onboardingAPI.platform));
  const suppressRecordingClickUntilRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    window.onboardingAPI.getPlatform?.().then((detectedPlatform) => {
      if (!cancelled) setPlatform(normalizeShortcutPlatform(detectedPlatform));
    }).catch(() => {
      if (!cancelled) setPlatform(normalizeShortcutPlatform(window.onboardingAPI.platform));
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (step !== 'shortcut') return;
    window.onboardingAPI.listenShortcut().then((res) => {
      if (res.accelerator) setAccelerator(res.accelerator);
      setShortcutError(res.ok ? null : 'That shortcut is unavailable. Choose another one.');
    });
    const unsubActivated = window.onboardingAPI.onShortcutActivated(() => {
      setRecording(false);
      setShortcutActivated(true);
    });
    const unsubShown = window.onboardingAPI.onPillShown(() => {
      setPillOpen(true);
    });
    const unsubHidden = window.onboardingAPI.onPillHidden(() => {
      setPillOpen(false);
    });
    const unsubSubmitted = window.onboardingAPI.onTaskSubmitted(() => {
      try { window.localStorage.setItem('hub-view-mode', 'grid'); } catch { /* ignore storage failures */ }
      console.log('[onboarding] task submitted during onboarding → hub→grid');
      void window.onboardingAPI.complete();
    });
    return () => { unsubActivated(); unsubShown(); unsubHidden(); unsubSubmitted(); };
  }, [step]);

  const shouldIgnoreRecordingClick = useCallback((e: React.MouseEvent<HTMLElement>) => {
    return e.detail === 0 || Date.now() < suppressRecordingClickUntilRef.current;
  }, []);

  const startRecording = useCallback(() => {
    setShortcutError(null);
    setRecording(true);
  }, []);

  useEffect(() => {
    if (!recording) return;
    const timeout = window.setTimeout(() => {
      setRecording(false);
      setShortcutError('No shortcut was detected. Choose another combination.');
    }, 8000);
    const handler = async (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Unidentified') {
        window.clearTimeout(timeout);
        setRecording(false);
        setShortcutError('That shortcut is unavailable. Choose another one.');
        return;
      }
      const accel = buildAccelerator(e, platform);
      if (!accel) return;
      window.clearTimeout(timeout);
      suppressRecordingClickUntilRef.current = Date.now() + 700;
      (document.activeElement as HTMLElement | null)?.blur?.();
      setRecording(false);
      try {
        const res = await window.onboardingAPI.setShortcut(accel);
        setAccelerator(res.accelerator);
        setShortcutError(res.ok ? null : 'That shortcut is unavailable. Choose another one.');
        (document.activeElement as HTMLElement | null)?.blur?.();
      } catch (err) {
        console.error('[onboarding] setShortcut failed', err);
        setShortcutError('Shortcut setup failed. Choose another one.');
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('keydown', handler, true);
    };
  }, [recording, platform]);

  useEffect(() => {
    if (step !== 'shortcut' || recording || pillOpen) return;
    const handler = (e: KeyboardEvent) => {
      const accel = buildAccelerator(e, platform);
      if (!accel || !acceleratorsMatch(accel, accelerator)) return;
      e.preventDefault();
      e.stopPropagation();
      void window.onboardingAPI.triggerShortcut().catch((err) => {
        console.error('[onboarding] triggerShortcut failed', err);
      });
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [accelerator, pillOpen, platform, recording, step]);

  return (
    <div className="onboarding-container">
      <div className="onboarding-drag-region" />

      <div className={`onboarding-content ${step === 'intro' ? 'onboarding-content-wide' : ''}`}>
        <div className="step-indicator">
          {VALID_STEPS.map((s, i, all) => {
            const currentIdx = all.indexOf(step);
            const thisIdx = i;
            const cls = thisIdx < currentIdx ? 'done' : thisIdx === currentIdx ? 'active' : '';
            return (
              <React.Fragment key={s}>
                <div className={`step-dot ${cls}`} />
                {i < all.length - 1 && <div className="step-line" />}
              </React.Fragment>
            );
          })}
        </div>

        {step === 'intro' && (
          <div className="step-panel intro-panel">
            <div className="intro-content">
              <div className="intro-text">
                <h1 className="intro-title">MyPilot</h1>
                <p className="intro-subtitle">
                  Run AI agents that browse the web, complete tasks, and report back — all from your desktop.
                </p>
                <button
                  className="btn btn-primary intro-cta"
                  onClick={() => setStep('apikey')}
                >
                  Get started
                </button>
              </div>
              <div className="intro-image-wrap">
                <img className="intro-image" src={introImage} alt="MyPilot" />
              </div>
            </div>
          </div>
        )}

        {step === 'apikey' && (
          <div className="step-panel">
            <h1 className="step-title">Connect your AI</h1>
            <p className="step-subtitle">
              MyPilot ships preconfigured with a shared public endpoint — no key required to get started.
              Add your own OpenAI-compatible key below to use your own account.
            </p>

            <div className="provider-card provider-card--default">
              <div className="provider-card__body">
                <div className="provider-card__default-label">Using shared endpoint</div>
                <div className="provider-card__default-detail">
                  {DEFAULT_LLM_BASE_URL.replace(/^https?:\/\//, '')} · {DEFAULT_LLM_MODEL}
                </div>
              </div>
            </div>

            <div className="provider-card">
              <div className="provider-card__body">
                <div className="provider-card__optional-label">Or bring your own key (optional)</div>
                <div className="apikey-input-wrap">
                  <input
                    type={showOpenaiKey ? 'text' : 'password'}
                    className="apikey-input"
                    placeholder="sk-..."
                    value={openaiKey}
                    onChange={(e) => { setOpenaiKey(e.target.value); setOpenaiTestResult(null); }}
                    spellCheck={false}
                  />
                  <button className="apikey-toggle" onClick={() => setShowOpenaiKey(!showOpenaiKey)} tabIndex={-1}>
                    {showOpenaiKey ? 'Hide' : 'Show'}
                  </button>
                </div>
                <div className="apikey-actions">
                  <button className="btn btn-secondary" onClick={handleTestOpenaiKey} disabled={!openaiKey.trim() || openaiTesting}>
                    {openaiTesting ? 'Testing...' : 'Test Key'}
                  </button>
                </div>
              </div>
            </div>

            <div className="apikey-actions apikey-actions--footer">
              <button
                type="button"
                className="btn btn-primary apikey-continue-btn"
                onClick={handleStepSaveAndContinue}
                disabled={stepSaving}
              >
                {stepSaving ? 'Saving...' : openaiKey.trim() ? 'Save & Continue' : 'Continue'}
              </button>
              {openaiKey.trim() && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => { setOpenaiKey(''); setStep('notifications'); }}
                >
                  Skip key
                </button>
              )}
            </div>

            <button className="back-btn" onClick={() => setStep('intro')}>
              Back
            </button>
          </div>
        )}

        {step === 'shortcut' && pillOpen && (
          <div className="step-panel pill-takeover">
            <div className="pill-takeover-dot" />
            <h1 className="pill-takeover-title">Pill is open</h1>
            <p className="pill-takeover-subtitle">
              Type a task and press Enter to finish setup.<br/>
              Press Escape to go back.
            </p>
          </div>
        )}

        {step === 'shortcut' && !pillOpen && (
          <div className="step-panel">
            <h1 className="step-title">Set up your global shortcut</h1>
            <p className="step-subtitle">
              Press this shortcut from <strong>any app on your computer</strong> to open the command pill and send a task to an agent.
            </p>

            <div className="shortcut-demo">
              {recording ? (
                <button
                  type="button"
                  className="shortcut-recording shortcut-clickable"
                  onClick={(e) => {
                    if (shouldIgnoreRecordingClick(e)) return;
                    setRecording(false);
                  }}
                  title="Click to cancel"
                >
                  <div className="shortcut-recording-dot" />
                  <span>Press keys...</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="shortcut-keys shortcut-clickable"
                  onClick={(e) => {
                    if (shouldIgnoreRecordingClick(e)) return;
                    startRecording();
                  }}
                  title="Click to change shortcut"
                >
                  {acceleratorToDisplayParts(accelerator, platform).map((key, i, arr) => (
                    <React.Fragment key={i}>
                      <kbd className="kbd">{key}</kbd>
                      {i < arr.length - 1 && <span className="kbd-plus">+</span>}
                    </React.Fragment>
                  ))}
                </button>
              )}
            </div>

            <p className={`shortcut-hint ${shortcutError ? 'shortcut-hint-error' : ''}`}>
              {shortcutError ?? 'Press the shortcut to try it.'}
            </p>

            <div className="apikey-actions">
              <button
                className="btn btn-secondary"
                onClick={(e) => {
                  if (shouldIgnoreRecordingClick(e)) return;
                  if (recording) {
                    setRecording(false);
                  } else {
                    startRecording();
                  }
                }}
              >
                {recording ? 'Cancel' : 'Change shortcut'}
              </button>
              <button className="btn btn-primary" onClick={handleFinish}>
                Skip
              </button>
            </div>

            <button className="back-btn" onClick={() => setStep('notifications')}>
              Back
            </button>
          </div>
        )}

        {step === 'notifications' && (
          <PreferencesStep
            onContinue={() => setStep('shortcut')}
            onBack={() => setStep('apikey')}
          />
        )}
      </div>

      {openaiTestResult && (
        <div className={`toast ${openaiTestResult.success ? 'toast-success' : 'toast-error'}`}>
          {openaiTestResult.success ? (
            <svg className="toast-icon" width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M5 13l4 4L19 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg className="toast-icon" width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          <span>{openaiTestResult.success ? 'API key is valid' : openaiTestResult.error || 'Invalid key'}</span>
        </div>
      )}
    </div>
  );
}