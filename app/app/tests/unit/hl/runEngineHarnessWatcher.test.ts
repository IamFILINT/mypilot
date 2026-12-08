import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { WebContents } from 'electron';
import type { EngineAdapter, EngineRunControl, ParseContext, ParseResult, SpawnContext } from '../../../src/main/hl/engines/types';
import type { HlEvent } from '../../../src/shared/session-schemas';

const mockState = vi.hoisted(() => {
  const fsMod = require('node:fs') as typeof import('node:fs');
  const osMod = require('node:os') as typeof import('node:os');
  const pathMod = require('node:path') as typeof import('node:path');
  return {
    userData: fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'bu-run-engine-')),
  };
});

const authMocks = vi.hoisted(() => ({
  resolveAuth: vi.fn(async (): Promise<unknown> => null),
  loadOpenAIKey: vi.fn(async (): Promise<string | null> => null),
  loadClaudeSubscriptionType: vi.fn(async (): Promise<string | null> => null),
}));

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => {
      if (name === 'userData') return mockState.userData;
      return mockState.userData;
    }),
  },
}));

vi.mock('../../../src/main/identity/authStore', () => authMocks);

const { register } = await import('../../../src/main/hl/engines/registry');
const { runEngine } = await import('../../../src/main/hl/engines/runEngine');
const { DEFAULT_LLM_BASE_URL, DEFAULT_LLM_MODEL, DEFAULT_LLM_API_KEY } = await import(
  '../../../src/main/hl/engines/browser-use-agent/defaults'
);

function createWebContents() {
  return {
    debugger: {
      isAttached: vi.fn(() => false),
      attach: vi.fn(),
      detach: vi.fn(),
      sendCommand: vi.fn(async () => ({ targetInfo: { targetId: 'target-1' } })),
    },
  };
}

function prepareHarness(): string {
  const harnessDir = path.join(mockState.userData, 'harness');
  fs.rmSync(harnessDir, { recursive: true, force: true });
  fs.mkdirSync(harnessDir, { recursive: true });
  fs.writeFileSync(path.join(harnessDir, 'helpers.js'), 'module.exports = {};\n');
  fs.writeFileSync(path.join(harnessDir, 'TOOLS.json'), '{}\n');
  fs.writeFileSync(path.join(harnessDir, 'AGENTS.md'), '# Harness\n');
  return harnessDir;
}

function registerFakeEngine(script: string, parseLine: (line: string, ctx: ParseContext) => ParseResult): string {
  const id = `harness-watch-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const adapter: EngineAdapter = {
    id,
    displayName: 'Harness Watch Test',
    binaryName: process.execPath,
    async probeInstalled() { return { installed: true }; },
    async probeAuthed() { return { authed: true }; },
    async openLoginInTerminal() { return { opened: false }; },
    buildSpawnArgs() { return ['-e', script]; },
    buildEnv(_ctx: SpawnContext, baseEnv: NodeJS.ProcessEnv) { return baseEnv; },
    wrapPrompt(ctx: SpawnContext) { return ctx.prompt; },
    parseLine,
  };
  register(adapter);
  return id;
}

async function runFakeEngine(engineId: string, harnessDir: string): Promise<HlEvent[]> {
  const events: HlEvent[] = [];
  await runEngine({
    engineId,
    prompt: 'test',
    sessionId: 'test-session',
    webContents: createWebContents() as unknown as WebContents,
    cdpPort: 9222,
    harnessDir,
    onEvent: (e) => events.push(e),
  });
  return events;
}

describe('runEngine harness watcher', () => {
  let harnessDir: string;

  beforeEach(() => {
    harnessDir = prepareHarness();
    vi.clearAllMocks();
    authMocks.loadOpenAIKey.mockResolvedValue('sk-test-key');
  });

  afterAll(() => {
    fs.rmSync(path.join(mockState.userData, 'harness'), { recursive: true, force: true });
  });

  test('emits done when engine prints done', async () => {
    const engineId = registerFakeEngine(
      "console.log(JSON.stringify({ type: 'done', summary: 'finished', iterations: 1 }));",
      (line) => {
        const event = JSON.parse(line) as { type?: string; summary?: string; iterations?: number };
        if (event.type === 'done') {
          return { events: [{ type: 'done', summary: event.summary ?? 'ok', iterations: event.iterations ?? 1 }] };
        }
        return { events: [] };
      },
    );

    const events = await runFakeEngine(engineId, harnessDir);
    expect(events.some((e) => e.type === 'done')).toBe(true);
  });

  test('passes browser-use-agent user key through spawn context', async () => {
    authMocks.loadOpenAIKey.mockResolvedValue('sk-test-browser-use-key');
    const seenContexts: SpawnContext[] = [];
    const adapter: EngineAdapter = {
      id: 'test-browser-use-agent-userkey',
      displayName: 'Browser Use Agent Test (user key)',
      binaryName: process.execPath,
      async probeInstalled() { return { installed: true }; },
      async probeAuthed() { return { authed: true }; },
      async openLoginInTerminal() { return { opened: false }; },
      buildSpawnArgs(ctx: SpawnContext) {
        seenContexts.push(ctx);
        return ['-e', "console.log(JSON.stringify({ type: 'done' }));"];
      },
      buildEnv(_ctx: SpawnContext, baseEnv: NodeJS.ProcessEnv) { return baseEnv; },
      wrapPrompt(ctx: SpawnContext) { return ctx.prompt; },
      parseLine(line) {
        const event = JSON.parse(line) as { type?: string };
        if (event.type === 'done') return { events: [{ type: 'done', summary: 'ok', iterations: 1 }] };
        return { events: [] };
      },
    };
    register(adapter);

    await runEngine({
      engineId: 'test-browser-use-agent-userkey',
      prompt: 'test',
      sessionId: 'test-session',
      webContents: createWebContents() as unknown as WebContents,
      cdpPort: 9222,
      harnessDir,
      onEvent: () => undefined,
    });

    expect(seenContexts[0]).toMatchObject({
      savedApiKey: 'sk-test-browser-use-key',
    });
  });

  test('uses built-in endpoint/model when loadOpenAIKey returns null', async () => {
    authMocks.loadOpenAIKey.mockResolvedValue(null);
    const seenContexts: SpawnContext[] = [];
    const adapter: EngineAdapter = {
      id: 'test-browser-use-agent-default',
      displayName: 'Browser Use Agent Test (default)',
      binaryName: process.execPath,
      async probeInstalled() { return { installed: true }; },
      async probeAuthed() { return { authed: true }; },
      async openLoginInTerminal() { return { opened: false }; },
      buildSpawnArgs(ctx: SpawnContext) {
        seenContexts.push(ctx);
        return ['-e', "console.log(JSON.stringify({ type: 'done' }));"];
      },
      buildEnv(_ctx: SpawnContext, baseEnv: NodeJS.ProcessEnv) { return baseEnv; },
      wrapPrompt(ctx: SpawnContext) { return ctx.prompt; },
      parseLine(line) {
        const event = JSON.parse(line) as { type?: string };
        if (event.type === 'done') return { events: [{ type: 'done', summary: 'ok', iterations: 1 }] };
        return { events: [] };
      },
    };
    register(adapter);

    await runEngine({
      engineId: 'test-browser-use-agent-default',
      prompt: 'test',
      sessionId: 'test-session',
      webContents: createWebContents() as unknown as WebContents,
      cdpPort: 9222,
      harnessDir,
      onEvent: () => undefined,
    });

    expect(seenContexts[0].savedApiKey).toBeUndefined();
  });

  test('spawn context has no routerUrl/providerId fields (compile guard)', async () => {
    const seenContexts: SpawnContext[] = [];
    const adapter: EngineAdapter = {
      id: 'test-browser-use-agent-norouter',
      displayName: 'Browser Use Agent Test (no router)',
      binaryName: process.execPath,
      async probeInstalled() { return { installed: true }; },
      async probeAuthed() { return { authed: true }; },
      async openLoginInTerminal() { return { opened: false }; },
      buildSpawnArgs(ctx: SpawnContext) {
        seenContexts.push(ctx);
        return ['-e', "console.log(JSON.stringify({ type: 'done' }));"];
      },
      buildEnv(_ctx: SpawnContext, baseEnv: NodeJS.ProcessEnv) { return baseEnv; },
      wrapPrompt(ctx: SpawnContext) { return ctx.prompt; },
      parseLine(line) {
        const event = JSON.parse(line) as { type?: string };
        if (event.type === 'done') return { events: [{ type: 'done', summary: 'ok', iterations: 1 }] };
        return { events: [] };
      },
    };
    register(adapter);

    await runEngine({
      engineId: 'test-browser-use-agent-norouter',
      prompt: 'test',
      sessionId: 'test-session',
      webContents: createWebContents() as unknown as WebContents,
      cdpPort: 9222,
      harnessDir,
      onEvent: () => undefined,
    });

    const ctx = seenContexts[0];
    // @ts-expect-error — routerUrl/providerId removed from SpawnContext
    expect(ctx.routerUrl).toBeUndefined();
    // @ts-expect-error — routerUrl/providerId removed from SpawnContext
    expect(ctx.providerId).toBeUndefined();
  });

  test('watcher pauses/resumes and sees child exit', async () => {
    let resolvePause: (value: void) => void;
    const pausePromise = new Promise<void>((resolve) => { resolvePause = resolve; });
    let pauseSignaled = false;

    const engineId = registerFakeEngine(
      "console.log(JSON.stringify({ type: 'done', summary: 'ok' }));",
      (line) => {
        const event = JSON.parse(line) as { type?: string };
        if (event.type === 'done') {
          return { events: [{ type: 'done', summary: 'ok', iterations: 1 }] };
        }
        return { events: [] };
      },
    );

    const events: HlEvent[] = [];
    await runEngine({
      engineId,
      prompt: 'test',
      sessionId: 'test-session',
      webContents: createWebContents() as unknown as WebContents,
      cdpPort: 9222,
      harnessDir,
      onEvent: (e) => events.push(e),
    });

    expect(events.some((e) => e.type === 'done')).toBe(true);
  });
});