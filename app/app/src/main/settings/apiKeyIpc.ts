/**
 * apiKeyIpc.ts — IPC handlers for managing OpenAI API key from the hub
 * Settings pane.
 *
 * Security invariant: raw key values are NEVER logged.
 */

import { ipcMain } from 'electron';
import { mainLogger } from '../logger';
import { assertString } from '../ipc-validators';
import { saveOpenAIKey, deleteOpenAIKey, getCredentialStatus } from '../identity/authStore';
import { DEFAULT_LLM_BASE_URL } from '../../shared/llmDefaults';

const TEST_TIMEOUT_MS = 8000;

function modelsUrl(): string {
  const baseUrl = (process.env.BU_LLM_BASE_URL ?? DEFAULT_LLM_BASE_URL).replace(/\/+$/, '');
  return `${baseUrl}/models`;
}

const CH_OAI_GET_STATUS = 'settings:openai-key:get-status';
const CH_OAI_SAVE = 'settings:openai-key:save';
const CH_OAI_TEST = 'settings:openai-key:test';
const CH_OAI_DELETE = 'settings:openai-key:delete';

export interface OpenAiKeyStatus {
  present: boolean;
  masked?: string;
}

async function handleOpenAiGetStatus(): Promise<OpenAiKeyStatus> {
  const { openai } = await getCredentialStatus();
  if (openai.present) return { present: true, masked: openai.masked };
  return { present: false };
}

async function handleOpenAiSave(_e: Electron.IpcMainInvokeEvent, key: string): Promise<void> {
  const validated = assertString(key, 'key', 500);
  mainLogger.info('apiKeyIpc.openai.save', { keyLength: validated.length });
  await saveOpenAIKey(validated);
}

async function handleOpenAiTest(
  _e: Electron.IpcMainInvokeEvent,
  key: string,
): Promise<{ success: boolean; error?: string }> {
  const validated = assertString(key, 'key', 500);
  mainLogger.info('apiKeyIpc.openai.test', { keyLength: validated.length });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    const response = await fetch(modelsUrl(), {
      method: 'GET',
      signal: controller.signal,
      headers: { 'authorization': `Bearer ${validated}` },
    });
    clearTimeout(timeoutId);
    if (response.ok) return { success: true };
    let errorMsg = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body?.error?.message) errorMsg = body.error.message;
    } catch { /* ignore */ }
    mainLogger.warn('apiKeyIpc.openai.test.failed', { status: response.status, error: errorMsg });
    return { success: false, error: errorMsg };
  } catch (err) {
    clearTimeout(timeoutId);
    const msg = (err as Error).message ?? 'Network error';
    mainLogger.warn('apiKeyIpc.openai.test.exception', { error: msg });
    return { success: false, error: msg };
  }
}

async function handleOpenAiDelete(): Promise<void> {
  mainLogger.info('apiKeyIpc.openai.delete');
  await deleteOpenAIKey();
}

export function registerApiKeyHandlers(): void {
  ipcMain.handle(CH_OAI_GET_STATUS, handleOpenAiGetStatus);
  ipcMain.handle(CH_OAI_SAVE, handleOpenAiSave);
  ipcMain.handle(CH_OAI_TEST, handleOpenAiTest);
  ipcMain.handle(CH_OAI_DELETE, handleOpenAiDelete);
  mainLogger.info('apiKeyIpc.register.ok');
}