import { contextBridge, ipcRenderer } from 'electron';
import {
  validateSession,
  validateSessionList,
  validateHlEvent,
  validateTabs,
  validatePoolStats,
} from '../shared/session-schemas';
import type { AgentSession, HlEvent, TabInfo, BrowserPoolStats } from '../shared/session-schemas';
import { createPopupBridge } from './popupBridge';

contextBridge.exposeInMainWorld('electronAPI', {
  // Structured renderer log bridge — see renderer/shared/logger.ts and
  // main/rendererLogIpc.ts. Fire-and-forget; never blocks the caller.
  log: (
    level: 'debug' | 'info' | 'warn' | 'error',
    ns: string,
    msg: string,
    extra?: Record<string, unknown>,
  ): void => {
    try {
      ipcRenderer.send('renderer:log', level, ns, msg, extra);
    } catch {
      // Swallow — logging must not crash the renderer.
    }
  },
  shell: {
    platform: process.platform,
    getPlatform: (): Promise<string> => ipcRenderer.invoke('shell:get-platform'),
    setOverlay: (active: boolean): void => {
      ipcRenderer.send('shell:set-overlay', active);
    },
    openExternal: (url: string): Promise<{ opened: boolean }> =>
      ipcRenderer.invoke('shell:open-external', url),
  },
  pill: {
    toggle: (): Promise<void> => ipcRenderer.invoke('pill:toggle'),
    hide: (): Promise<void> => ipcRenderer.invoke('pill:hide'),
  },
  logs: {
    toggle: (
      sessionId: string,
      anchor?: { x: number; y: number; width: number; height: number },
    ): Promise<boolean> => ipcRenderer.invoke('logs:toggle', sessionId, anchor),
    show: (
      sessionId: string,
      anchor?: { x: number; y: number; width: number; height: number },
    ): Promise<boolean> => ipcRenderer.invoke('logs:show', sessionId, anchor),
    close: (): Promise<void> => ipcRenderer.invoke('logs:close'),
    focusFollowUp: (
      sessionId: string,
      anchor?: { x: number; y: number; width: number; height: number },
    ): Promise<void> => ipcRenderer.invoke('logs:focus-followup', sessionId, anchor),
    // Fire-and-forget during rapid hub resize — keeps dot/normal/full bounds
    // aligned to the pane rect without an invoke round-trip per frame.
    updateAnchor: (anchor: { x: number; y: number; width: number; height: number }): void => {
      ipcRenderer.send('logs:update-anchor', anchor);
    },
  },
  popup: createPopupBridge(),
  takeover: {
    show: (
      sessionId: string,
      bounds: { x: number; y: number; width: number; height: number },
      mode?: 'idle' | 'active',
    ): Promise<void> => ipcRenderer.invoke('takeover:show', sessionId, bounds, mode),
    hide: (sessionId: string): Promise<void> => ipcRenderer.invoke('takeover:hide', sessionId),
  },
  settings: {
    open: (): Promise<void> => ipcRenderer.invoke('settings:open'),
    openaiKey: {
      getStatus: (): Promise<{ present: boolean; masked?: string }> =>
        ipcRenderer.invoke('settings:openai-key:get-status'),
      save: (key: string): Promise<void> =>
        ipcRenderer.invoke('settings:openai-key:save', key),
      test: (key: string): Promise<{ success: boolean; error?: string }> =>
        ipcRenderer.invoke('settings:openai-key:test', key),
      delete: (): Promise<void> => ipcRenderer.invoke('settings:openai-key:delete'),
    },
    downloads: {
      get: (): Promise<{ directory: string; askWhereToSave: boolean; defaultDirectory: string }> =>
        ipcRenderer.invoke('settings:downloads:get'),
      set: (patch: { directory?: string; askWhereToSave?: boolean }): Promise<{ directory: string; askWhereToSave: boolean }> =>
        ipcRenderer.invoke('settings:downloads:set', patch),
      chooseDirectory: (): Promise<{ directory?: string; canceled?: boolean }> =>
        ipcRenderer.invoke('settings:downloads:choose-directory'),
      openDirectory: (): Promise<{ ok: boolean; error?: string }> =>
        ipcRenderer.invoke('settings:downloads:open-directory'),
    },
    privacy: {
      get: (): Promise<{ telemetry: boolean; telemetryUpdatedAt: string | null; version: number }> =>
        ipcRenderer.invoke('consent:get'),
      setTelemetry: (optedIn: boolean): Promise<{ telemetry: boolean; telemetryUpdatedAt: string | null; version: number }> =>
        ipcRenderer.invoke('consent:set-telemetry', optedIn),
      openSystemNotifications: (): Promise<{ ok: boolean; error?: string }> =>
        ipcRenderer.invoke('settings:open-system-notifications'),
    },
    theme: {
      get: (): Promise<{ mode: 'light' | 'dark' | 'system'; resolved: 'light' | 'dark' }> =>
        ipcRenderer.invoke('theme:get'),
      set: (mode: 'light' | 'dark' | 'system'): Promise<{ mode: 'light' | 'dark' | 'system'; resolved: 'light' | 'dark' }> =>
        ipcRenderer.invoke('theme:set', mode),
      onChange: (cb: (event: { mode: 'light' | 'dark' | 'system'; resolved: 'light' | 'dark' }) => void): (() => void) => {
        const handler = (_evt: unknown, payload: { mode: 'light' | 'dark' | 'system'; resolved: 'light' | 'dark' }) => cb(payload);
        ipcRenderer.on('theme:changed', handler);
        return () => ipcRenderer.removeListener('theme:changed', handler);
      },
    },
    app: {
      getInfo: (): Promise<{
        version: string;
        latestVersion: string | null;
        isLatestVersion: boolean | null;
        platform: string;
        packaged: boolean;
        updateSupported: boolean;
        canDownloadUpdate: boolean;
        updateFeedUrl: string;
      }> => ipcRenderer.invoke('settings:app:get-info'),
      downloadLatest: (): Promise<{
        ok: boolean;
        action: 'started-update-check' | 'unavailable';
        message: string;
      }> => ipcRenderer.invoke('settings:app:download-latest'),
      getUpdateStatus: (): Promise<{
        status: 'idle' | 'checking' | 'downloading' | 'ready' | 'error' | 'unavailable';
        version?: string;
        message?: string;
        error?: string;
        progress?: {
          percent: number | null;
          transferred: number | null;
          total: number | null;
          bytesPerSecond: number | null;
        };
      }> => ipcRenderer.invoke('settings:app:get-update-status'),
      installUpdate: (): Promise<{
        ok: boolean;
        action: 'install-started' | 'not-ready';
        message: string;
      }> => ipcRenderer.invoke('settings:app:install-update'),
      onUpdateStatus: (cb: (event: {
        status: 'idle' | 'checking' | 'downloading' | 'ready' | 'error' | 'unavailable';
        version?: string;
        message?: string;
        error?: string;
        progress?: {
          percent: number | null;
          transferred: number | null;
          total: number | null;
          bytesPerSecond: number | null;
        };
      }) => void): (() => void) => {
        const handler = (_event: unknown, payload: {
          status: 'idle' | 'checking' | 'downloading' | 'ready' | 'error' | 'unavailable';
          version?: string;
          message?: string;
          error?: string;
          progress?: {
            percent: number | null;
            transferred: number | null;
            total: number | null;
            bytesPerSecond: number | null;
          };
        }) => cb(payload);
        ipcRenderer.on('settings:app:update-status', handler);
        return () => ipcRenderer.removeListener('settings:app:update-status', handler);
      },
    },
  },
  telemetry: {
    capture: (name: string, props?: Record<string, string | number | boolean>): void => {
      ipcRenderer.invoke('telemetry:capture', name, props);
    },
  },
  sessions: {
    create: (
      promptOrPayload: string | { prompt: string; attachments?: Array<{ name: string; mime: string; bytes: Uint8Array }>; engine?: string },
    ): Promise<string> => ipcRenderer.invoke('sessions:create', promptOrPayload),
    start: (id: string): Promise<void> => ipcRenderer.invoke('sessions:start', id),
    cancel: (id: string): Promise<void> => ipcRenderer.invoke('sessions:cancel', id),
    pause: (id: string): Promise<{ paused?: boolean; error?: string }> => ipcRenderer.invoke('sessions:pause', id),
    halt: (id: string): Promise<void> => ipcRenderer.invoke('sessions:halt', id),
    steer: (id: string, message: string): Promise<{ queued?: boolean; error?: string }> =>
      ipcRenderer.invoke('sessions:steer', { id, message }),
    dismiss: (id: string): Promise<void> => ipcRenderer.invoke('sessions:dismiss', id),
    delete: (id: string): Promise<void> => ipcRenderer.invoke('sessions:delete', id),
    downloadOutput: (filePath: string): Promise<{ opened: boolean }> =>
      ipcRenderer.invoke('sessions:download-output', filePath),
    revealOutput: (filePath: string): Promise<{ revealed: boolean }> =>
      ipcRenderer.invoke('sessions:reveal-output', filePath),
    getAttachmentsByTurn: (
      sessionId: string,
      turnIndex: number,
    ): Promise<Array<{ id: number; name: string; mime: string; size: number; dataUrl?: string }>> =>
      ipcRenderer.invoke('sessions:get-attachments-by-turn', { sessionId, turnIndex }),
    readSkill: (payload: { domainTopic?: string; absPath?: string }): Promise<
      | { ok: true; path: string; filename: string; sizeBytes: number; mtimeMs: number; lineCount: number; title: string; description: string; body: string; truncated: boolean }
      | { ok: false; error: string }
    > => ipcRenderer.invoke('sessions:read-skill', payload),
    listEditors: (): Promise<Array<{ id: string; name: string }>> =>
      ipcRenderer.invoke('sessions:list-editors'),
    openInEditor: (editorId: string, filePath: string): Promise<{ opened: boolean }> =>
      ipcRenderer.invoke('sessions:open-in-editor', { editorId, filePath }),
    listEngines: (): Promise<Array<{ id: string; displayName: string; binaryName: string }>> =>
      ipcRenderer.invoke('sessions:list-engines'),
    engineStatus: (engineId: string): Promise<{
      id: string;
      displayName: string;
      installed: { installed: boolean; version?: string; error?: string };
      authed: { authed: boolean; error?: string };
    }> => ipcRenderer.invoke('sessions:engine-status', engineId),
    engineLogin: (engineId: string): Promise<{ opened: boolean; error?: string }> =>
      ipcRenderer.invoke('sessions:engine-login', engineId),
    engineInstall: (engineId: string): Promise<{
      opened: boolean;
      completed?: boolean;
      exitCode?: number | null;
      signal?: string | null;
      error?: string;
      command?: string;
      displayName?: string;
      stdout?: string;
      stderr?: string;
      installed?: { installed: boolean; version?: string; error?: string };
    }> =>
      ipcRenderer.invoke('sessions:engine-install', engineId),
    resume: (
      id: string,
      prompt: string,
      attachments?: Array<{ name: string; mime: string; bytes: Uint8Array }>,
    ): Promise<{ resumed?: boolean; queued?: boolean; error?: string }> =>
      ipcRenderer.invoke('sessions:resume', { id, prompt, attachments }),
    rerun: (id: string): Promise<{ rerun?: boolean; error?: string }> =>
      ipcRenderer.invoke('sessions:rerun', id),
    editAndRerun: (id: string, prompt: string): Promise<{ rerun?: boolean; error?: string }> =>
      ipcRenderer.invoke('sessions:rerun', { id, prompt }),
    previewStart: (id: string, ownerToken: string): Promise<{ ok: boolean; reason?: string }> =>
      ipcRenderer.invoke('sessions:preview-start', { id, ownerToken }),
    previewStop: (id: string, ownerToken: string): Promise<void> =>
      ipcRenderer.invoke('sessions:preview-stop', { id, ownerToken }),
    list: async (): Promise<AgentSession[]> => {
      const raw = await ipcRenderer.invoke('sessions:list');
      return validateSessionList(raw);
    },
    listAll: async (): Promise<AgentSession[]> => {
      const raw = await ipcRenderer.invoke('sessions:list-all');
      return validateSessionList(raw);
    },
    get: async (id: string): Promise<AgentSession | null> => {
      const raw = await ipcRenderer.invoke('sessions:get', id);
      if (!raw) return null;
      return validateSession(raw);
    },
    viewAttach: (id: string, bounds: { x: number; y: number; width: number; height: number }): Promise<boolean> =>
      ipcRenderer.invoke('sessions:view-attach', id, bounds),
    viewDetach: (id: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:view-detach', id),
    // Fire-and-forget during rapid window resize: avoid the invoke round-trip
    // (renderer → main → reply promise) that adds latency at 60+ events/sec.
    viewResize: (id: string, bounds: { x: number; y: number; width: number; height: number }): void => {
      ipcRenderer.send('sessions:view-resize', id, bounds);
    },
    viewIsAttached: (id: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:view-is-attached', id),
    viewsSetVisible: (visible: boolean): Promise<void> =>
      ipcRenderer.invoke('sessions:views-set-visible', visible),
    viewsDetachAll: (): Promise<void> =>
      ipcRenderer.invoke('sessions:views-detach-all'),
    getTabs: async (id: string): Promise<TabInfo[]> => {
      const raw = await ipcRenderer.invoke('sessions:get-tabs', id);
      return validateTabs(raw);
    },
    poolStats: async (): Promise<BrowserPoolStats> => {
      const raw = await ipcRenderer.invoke('sessions:pool-stats');
      return validatePoolStats(raw);
    },
    memory: (): Promise<{
      totalMb: number;
      totalCpuPercent?: number;
      sessions: Array<{ id: string; mb: number; cpuPercent?: number; status: string; processCount?: number }>;
      processes: Array<{
        pid?: number;
        label: string;
        type: string;
        component?: string;
        mb: number;
        cpuPercent?: number;
        sessionId?: string;
        engineId?: string;
        source?: string;
      }>;
      processCount: number;
      errors?: string[];
    }> => ipcRenderer.invoke('sessions:memory'),
    getTermReplay: (id: string): Promise<string> =>
      ipcRenderer.invoke('sessions:get-term-replay', id),
  },
  hotkeys: {
    getGlobalCmdbar: (): Promise<string> => ipcRenderer.invoke('hotkeys:get-global'),
    setGlobalCmdbar: (accel: string): Promise<{ ok: boolean; accelerator: string }> =>
      ipcRenderer.invoke('hotkeys:set-global', accel),
  },
  chromeImport: {
    detectProfiles: (): Promise<Array<{ id: string; directory: string; browserKey: string; browserName: string; name: string; email: string; avatarIcon: string }>> =>
      ipcRenderer.invoke('chrome-import:detect-profiles'),
    importCookies: (profileId: string): Promise<{
      profileId: string;
      browserName: string;
      profileDirectory: string;
      total: number;
      imported: number;
      failed: number;
      skipped: number;
      domains: string[];
      failedDomains: string[];
      errorReasons: Record<string, number>;
    }> => ipcRenderer.invoke('chrome-import:import-cookies', profileId),
    listCookies: (): Promise<Array<{
      name: string;
      domain: string;
      path: string;
      secure: boolean;
      httpOnly: boolean;
      expires: number | null;
      sameSite: string;
    }>> => ipcRenderer.invoke('chrome-import:list-cookies'),
    getSyncs: (): Promise<Record<string, {
      last_synced_at: string;
      imported: number;
      total: number;
      domain_count: number;
      new_cookies?: number;
      updated_cookies?: number;
      unchanged_cookies?: number;
      new_domain_count?: number;
      updated_domain_count?: number;
    }>> => ipcRenderer.invoke('chrome-import:get-syncs'),
  },
  on: {
    windowReady: (cb: () => void): (() => void) => {
      const handler = () => cb();
      ipcRenderer.on('window-ready', handler);
      return () => ipcRenderer.removeListener('window-ready', handler);
    },
    sessionUpdated: (cb: (session: AgentSession) => void): (() => void) => {
      const handler = (_event: unknown, raw: unknown) => {
        try {
          cb(validateSession(raw));
        } catch (err) {
          console.error('[preload] sessionUpdated validation failed', err);
        }
      };
      ipcRenderer.on('session-updated', handler);
      return () => ipcRenderer.removeListener('session-updated', handler);
    },
    sessionBrowserGone: (cb: (id: string) => void): (() => void) => {
      const handler = (_event: unknown, id: string) => {
        if (typeof id === 'string') cb(id);
      };
      ipcRenderer.on('sessions:browser-gone', handler);
      return () => ipcRenderer.removeListener('sessions:browser-gone', handler);
    },
    sessionBrowserAttached: (cb: (id: string) => void): (() => void) => {
      const handler = (_event: unknown, id: string) => {
        if (typeof id === 'string') cb(id);
      };
      ipcRenderer.on('sessions:browser-attached', handler);
      return () => ipcRenderer.removeListener('sessions:browser-attached', handler);
    },
    sessionOutput: (cb: (id: string, event: HlEvent) => void): (() => void) => {
      const handler = (_event: unknown, id: string, raw: unknown) => {
        try {
          cb(id, validateHlEvent(raw));
        } catch (err) {
          console.error('[preload] sessionOutput validation failed', err);
        }
      };
      ipcRenderer.on('session-output', handler);
      return () => ipcRenderer.removeListener('session-output', handler);
    },
    sessionOutputTerm: (cb: (id: string, bytes: string) => void): (() => void) => {
      const handler = (_event: unknown, id: string, bytes: string) => {
        if (typeof id === 'string' && typeof bytes === 'string') cb(id, bytes);
      };
      ipcRenderer.on('session-output-term', handler);
      return () => ipcRenderer.removeListener('session-output-term', handler);
    },
    sessionPreviewFrame: (cb: (id: string, dataB64: string) => void): (() => void) => {
      const handler = (_event: unknown, id: string, dataB64: string) => {
        if (typeof id === 'string' && typeof dataB64 === 'string') cb(id, dataB64);
      };
      ipcRenderer.on('session-preview-frame', handler);
      return () => ipcRenderer.removeListener('session-preview-frame', handler);
    },
    openSettings: (cb: () => void): (() => void) => {
      const handler = () => cb();
      ipcRenderer.on('open-settings', handler);
      return () => ipcRenderer.removeListener('open-settings', handler);
    },
    zoomChanged: (cb: (factor: number) => void): (() => void) => {
      const handler = (_event: unknown, factor: number) => cb(factor);
      ipcRenderer.on('zoom-changed', handler);
      return () => ipcRenderer.removeListener('zoom-changed', handler);
    },
pillToggled: (cb: () => void): (() => void) => {
      const handler = () => cb();
      ipcRenderer.on('pill-toggled', handler);
      return () => ipcRenderer.removeListener('pill-toggled', handler);
    },
    globalCmdbarChanged: (cb: (accelerator: string) => void): (() => void) => {
      const handler = (_event: unknown, accelerator: string) => cb(accelerator);
      ipcRenderer.on('hotkeys:global-changed', handler);
      return () => ipcRenderer.removeListener('hotkeys:global-changed', handler);
    },
    forceViewMode: (cb: (mode: 'dashboard' | 'grid' | 'list') => void): (() => void) => {
      const handler = (_event: unknown, mode: 'dashboard' | 'grid' | 'list') => cb(mode);
      ipcRenderer.on('hub:force-view-mode', handler);
      return () => ipcRenderer.removeListener('hub:force-view-mode', handler);
    },
  },
});
