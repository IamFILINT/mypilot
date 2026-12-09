import React, { useEffect, useState } from 'react';
import { CookieBrowser, type CookieBrowserApi } from '../shared/CookieBrowser';
import { useToast } from '@/renderer/components/base/Toast';
import { DEFAULT_LLM_BASE_URL, DEFAULT_LLM_MODEL } from '../../shared/llmDefaults';

interface OpenAiStatus {
  present: boolean;
  masked?: string;
}

interface ConnectionsPaneProps {
  connectionsSectionId?: string;
  browserSyncSectionId?: string;
}

export function ConnectionsPane({
  embedded,
  connectionsSectionId,
  browserSyncSectionId,
}: ConnectionsPaneProps): React.ReactElement {
  const toast = useToast();
  const [openaiStatus, setOpenaiStatus] = useState<OpenAiStatus>({ present: false });
  const [openaiEditing, setOpenaiEditing] = useState(false);
  const [openaiDraft, setOpenaiDraft] = useState('');
  const [openaiTesting, setOpenaiTesting] = useState(false);
  const [openaiError, setOpenaiError] = useState<string | null>(null);
  const [openaiLoaded, setOpenaiLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await window.electronAPI?.settings?.openaiKey?.getStatus?.();
        if (!cancelled && res) setOpenaiStatus({ present: res.present, masked: res.masked });
      } catch (err) {
        console.warn('[connections] openai getStatus failed', err);
      } finally {
        if (!cancelled) setOpenaiLoaded(true);
      }
    };
    load();
    return () => { cancelled = true; };
  }, []);

  const handleOpenaiSave = async (key: string) => {
    setOpenaiError(null);
    try {
      await window.electronAPI?.settings?.openaiKey?.save?.(key);
      const res = await window.electronAPI?.settings?.openaiKey?.getStatus?.();
      if (res) setOpenaiStatus({ present: res.present, masked: res.masked });
      setOpenaiEditing(false);
      setOpenaiDraft('');
      toast.show({ variant: 'success', title: 'OpenAI key saved' });
    } catch (err) {
      setOpenaiError((err as Error).message ?? 'Failed to save key');
    }
  };

  const handleOpenaiDelete = async () => {
    setOpenaiError(null);
    try {
      await window.electronAPI?.settings?.openaiKey?.delete?.();
      setOpenaiStatus({ present: false });
      toast.show({ variant: 'info', title: 'OpenAI key removed' });
    } catch (err) {
      setOpenaiError((err as Error).message ?? 'Failed to delete key');
    }
  };

  const handleOpenaiTest = async (key: string) => {
    setOpenaiTesting(true);
    setOpenaiError(null);
    try {
      const res = await window.electronAPI?.settings?.openaiKey?.test?.(key);
      if (res?.success) {
        toast.show({ variant: 'success', title: 'OpenAI key is valid' });
      } else {
        setOpenaiError(res?.error ?? 'Invalid key');
      }
    } catch (err) {
      setOpenaiError((err as Error).message ?? 'Test failed');
    } finally {
      setOpenaiTesting(false);
    }
  };

  const startOpenaiEdit = () => {
    setOpenaiDraft('');
    setOpenaiError(null);
    setOpenaiEditing(true);
  };

  const cancelOpenaiEdit = () => {
    setOpenaiEditing(false);
    setOpenaiDraft('');
    setOpenaiError(null);
  };

  const cookieApi: CookieBrowserApi = {
    detectProfiles: () => window.electronAPI?.onboarding?.detectChromeProfiles?.() ?? Promise.resolve([]),
    importCookies: (profileId) =>
      window.electronAPI?.onboarding?.importChromeProfileCookies?.(profileId)
      ?? Promise.reject(new Error('Cookie import is unavailable')),
    listCookies: () => window.electronAPI?.onboarding?.listSessionCookies?.() ?? Promise.resolve([]),
    getSyncs: () => window.electronAPI?.onboarding?.getChromeProfileSyncs?.() ?? Promise.resolve({}),
  };

  return (
    <div className="connections-pane">
      <section
        id={connectionsSectionId ?? 'settings-connections'}
        className="connections-pane__section"
        aria-labelledby="connections-title"
      >
        <h2 id="connections-title" className="connections-pane__section-title">
          AI connection
        </h2>
        <p className="connections-pane__section-desc">
          MyPilot Agent works out of the box with a shared public endpoint. Add your own OpenAI-compatible API key to use your own account.
        </p>

        <div className="conn-card conn-card--default">
          <div className="conn-card__logo">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </div>
          <div className="conn-card__body">
            <div className="conn-card__header">
              <span className="conn-card__name">Shared endpoint</span>
              <span className="conn-card__dot conn-card__dot--connected" />
            </div>
            <div className="conn-card__status">
              <span className="conn-card__masked">
                {DEFAULT_LLM_BASE_URL.replace(/^https?:\/\//, '')} · {DEFAULT_LLM_MODEL}
              </span>
            </div>
          </div>
        </div>

        <div className="conn-card">
          <div className="conn-card__logo">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </div>
          <div className="conn-card__body">
            <div className="conn-card__header">
              <span className="conn-card__name">Your API key (optional)</span>
              <span className={`conn-card__dot ${!openaiLoaded ? 'conn-card__dot--connecting' : openaiStatus.present ? 'conn-card__dot--connected' : 'conn-card__dot--disconnected'}`} />
            </div>

            {!openaiEditing && !openaiStatus.present && (
              <div className="conn-card__actions">
                <button
                  className="btn btn-secondary"
                  onClick={startOpenaiEdit}
                >
                  Add API key
                </button>
              </div>
            )}

            {!openaiEditing && openaiStatus.present && (
              <>
                <div className="conn-card__status">
                  <span className="conn-card__masked">{openaiStatus.masked}</span>
                  <div className="conn-card__actions conn-card__actions--inline">
                    <button
                      className="btn btn-secondary"
                      onClick={startOpenaiEdit}
                    >
                      Change key
                    </button>
                    <button
                      className="btn btn-secondary btn--danger"
                      onClick={handleOpenaiDelete}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                {openaiError && (
                  <div className="conn-card__error">{openaiError}</div>
                )}
              </>
            )}

            {openaiEditing && (
              <div className="conn-card__keyform">
                <div className="apikey-input-wrap">
                  <input
                    type="password"
                    className="apikey-input"
                    placeholder="sk-..."
                    value={openaiDraft}
                    onChange={(e) => { setOpenaiDraft(e.target.value); setOpenaiError(null); }}
                    autoFocus
                    spellCheck={false}
                  />
                </div>
                <div className="apikey-actions">
                  <button className="btn btn-secondary" onClick={cancelOpenaiEdit}>
                    Cancel
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => handleOpenaiTest(openaiDraft.trim())}
                    disabled={!openaiDraft.trim() || openaiTesting}
                  >
                    {openaiTesting ? 'Testing…' : 'Test key'}
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={() => handleOpenaiSave(openaiDraft.trim())}
                    disabled={!openaiDraft.trim()}
                  >
                    Save
                  </button>
                </div>
                {openaiError && <div className="conn-card__error">{openaiError}</div>}
              </div>
            )}
          </div>
        </div>
      </section>

      <section
        id={browserSyncSectionId ?? 'settings-browser-sync'}
        className="connections-pane__section"
        aria-labelledby="browser-sync-title"
      >
        <h2 id="browser-sync-title" className="connections-pane__section-title">
          Browser cookie sync
        </h2>
        <p className="connections-pane__section-desc">
          Import cookies so agents can browse as you. Credentials never leave your machine.
        </p>
        <CookieBrowser api={cookieApi} hideHeader />
      </section>
    </div>
  );
}