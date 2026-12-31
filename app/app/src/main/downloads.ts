/**
 * Download preferences and Chromium-style download handling.
 *
 * Preferences live in <userData>/downloads.json:
 *   - directory: where downloads are saved (default: OS Downloads folder)
 *   - askWhereToSave: prompt for a path before each browser download
 *
 * The embedded browser views use Electron's default session, so one
 * `will-download` listener on that session covers every session window.
 * Agent downloads are handled by the sidecar (which also copies the completed
 * file into the directory configured here).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, Notification, shell } from 'electron';
import type { DownloadItem, Session, WebContents } from 'electron';
import { mainLogger } from './logger';

const SETTINGS_FILE = 'downloads.json';

export interface DownloadsSettings {
  directory: string;
  askWhereToSave: boolean;
}

export interface DownloadsSettingsView extends DownloadsSettings {
  defaultDirectory: string;
}

export function defaultDownloadsDirectory(): string {
  try {
    return app.getPath('downloads');
  } catch {
    return path.join(os.homedir(), 'Downloads');
  }
}

function settingsFilePath(): string {
  return path.join(app.getPath('userData'), SETTINGS_FILE);
}

export function getDownloadsSettings(): DownloadsSettings {
  const fallback = defaultDownloadsDirectory();
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFilePath(), 'utf-8')) as Partial<DownloadsSettings>;
    const directory = typeof parsed.directory === 'string' && path.isAbsolute(parsed.directory)
      ? path.normalize(parsed.directory)
      : fallback;
    return {
      directory,
      askWhereToSave: parsed.askWhereToSave === true,
    };
  } catch {
    return { directory: fallback, askWhereToSave: false };
  }
}

export function getDownloadsSettingsView(): DownloadsSettingsView {
  return { ...getDownloadsSettings(), defaultDirectory: defaultDownloadsDirectory() };
}

export function setDownloadsSettings(patch: Partial<DownloadsSettings>): DownloadsSettings {
  const current = getDownloadsSettings();
  const next: DownloadsSettings = { ...current };
  if (typeof patch.directory === 'string' && path.isAbsolute(patch.directory)) {
    next.directory = path.normalize(patch.directory);
  }
  if (typeof patch.askWhereToSave === 'boolean') {
    next.askWhereToSave = patch.askWhereToSave;
  }
  try {
    const file = settingsFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf-8');
  } catch (err) {
    mainLogger.warn('downloads.saveSettings.failed', { error: (err as Error).message });
  }
  return next;
}

export function ensureDirectory(directory: string): string | null {
  try {
    fs.mkdirSync(directory, { recursive: true });
    const stat = fs.statSync(directory);
    return stat.isDirectory() ? directory : null;
  } catch (err) {
    mainLogger.warn('downloads.ensureDirectory.failed', { directory, error: (err as Error).message });
    return null;
  }
}

/** Chromium-style unique name: report.pdf, report (1).pdf, report (2).pdf ... */
export function uniqueDownloadPath(directory: string, rawFilename: string): string {
  const base = path.basename(rawFilename || 'download').replace(/[\\/:*?"<>|]/g, '_') || 'download';
  let candidate = path.join(directory, base);
  if (!fs.existsSync(candidate)) return candidate;
  const ext = path.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  for (let n = 1; n < 10_000; n += 1) {
    candidate = path.join(directory, `${stem} (${n})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(directory, `${stem} (${Date.now()})${ext}`);
}

export async function chooseDownloadsDirectory(): Promise<{ directory?: string; canceled?: boolean }> {
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  const options: Electron.OpenDialogOptions = {
    title: 'Choose download folder',
    defaultPath: getDownloadsSettings().directory,
    properties: ['openDirectory', 'createDirectory'],
  };
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) return { canceled: true };
  return { directory: path.normalize(result.filePaths[0]) };
}

export async function openDownloadsDirectory(): Promise<{ ok: boolean; error?: string }> {
  const dir = ensureDirectory(getDownloadsSettings().directory);
  if (!dir) return { ok: false, error: 'Download folder is not available.' };
  const error = await shell.openPath(dir);
  if (error) return { ok: false, error };
  return { ok: true };
}

function notifyDownloadComplete(filename: string, savePath: string): void {
  if (!Notification.isSupported()) return;
  const notif = new Notification({
    title: 'Download complete',
    body: `${filename}\nSaved to ${path.dirname(savePath)}`,
  });
  notif.on('click', () => {
    shell.showItemInFolder(savePath);
  });
  notif.show();
}

async function handleDownload(item: DownloadItem, webContents: WebContents): Promise<void> {
  const settings = getDownloadsSettings();
  const filename = item.getFilename() || 'download';
  let savePath: string;

  if (settings.askWhereToSave) {
    const win = BrowserWindow.fromWebContents(webContents) ?? undefined;
    const defaultPath = path.join(settings.directory, filename);
    try {
      const options: Electron.SaveDialogOptions = { title: 'Save file', defaultPath };
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) {
        item.cancel();
        mainLogger.info('downloads.canceled', { filename });
        return;
      }
      savePath = result.filePath;
    } catch (err) {
      item.cancel();
      mainLogger.warn('downloads.saveDialog.failed', { filename, error: (err as Error).message });
      return;
    }
  } else {
    const dir = ensureDirectory(settings.directory) ?? ensureDirectory(defaultDownloadsDirectory());
    if (!dir) {
      item.cancel();
      mainLogger.warn('downloads.noDirectory', { filename, directory: settings.directory });
      return;
    }
    savePath = uniqueDownloadPath(dir, filename);
  }

  const finalName = path.basename(savePath);
  item.setSavePath(savePath);
  mainLogger.info('downloads.start', {
    filename: finalName,
    directory: path.dirname(savePath),
    askWhereToSave: settings.askWhereToSave,
  });

  item.once('done', (_event, state) => {
    mainLogger.info('downloads.done', { filename: finalName, savePath, state });
    if (state === 'completed') notifyDownloadComplete(finalName, savePath);
  });
}

/** Attach the Chromium-style download handler to the embedded browser session. */
export function attachDownloadHandler(browserSession: Session): void {
  browserSession.on('will-download', (_event, item, webContents) => {
    void handleDownload(item, webContents);
  });
  mainLogger.info('downloads.handlerAttached', {});
}
