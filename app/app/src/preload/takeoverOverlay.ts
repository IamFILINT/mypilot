import { contextBridge, ipcRenderer } from 'electron';

type ModeListener = (mode: 'idle' | 'active') => void;

contextBridge.exposeInMainWorld('takeoverOverlay', {
  onMode(listener: ModeListener): () => void {
    const handler = (_event: unknown, mode: unknown): void => {
      if (mode === 'idle' || mode === 'active') listener(mode);
    };
    ipcRenderer.on('takeover:mode', handler);
    return () => ipcRenderer.removeListener('takeover:mode', handler);
  },
  stop(sessionId: string): Promise<unknown> {
    return ipcRenderer.invoke('takeover:stop', sessionId);
  },
});
