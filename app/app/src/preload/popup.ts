import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppPopupAction,
  AppPopupContentSize,
  AppPopupOpenRequest,
} from '../shared/app-popup';

contextBridge.exposeInMainWorld('popupHostAPI', {
  ready: (): void => {
    ipcRenderer.send('app-popup:renderer-ready');
  },
  onRender: (cb: (request: AppPopupOpenRequest) => void): (() => void) => {
    const handler = (_evt: unknown, request: AppPopupOpenRequest): void => cb(request);
    ipcRenderer.on('app-popup:render', handler);
    return () => ipcRenderer.removeListener('app-popup:render', handler);
  },
  contentReady: (popupId: string): void => {
    ipcRenderer.send('app-popup:content-ready', popupId);
  },
  resize: (size: AppPopupContentSize): void => {
    ipcRenderer.send('app-popup:content-size', size);
  },
  action: (action: AppPopupAction): void => {
    ipcRenderer.send('app-popup:action', action);
  },
  close: (popupId: string, reason?: string): void => {
    ipcRenderer.send('app-popup:close-from-popup', { popupId, reason });
  },
});

contextBridge.exposeInMainWorld('electronAPI', {
  sessions: {
    cancel: (id: string): Promise<void> => ipcRenderer.invoke('sessions:cancel', id),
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
    }> => ipcRenderer.invoke('sessions:engine-install', engineId),
  },
});
