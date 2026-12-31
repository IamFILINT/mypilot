/**
 * MyPilot Agent engine adapter — wraps the Python sidecar
 * (sidecar/run_agent.py) running the OSS browser-use Agent with a
 * self-contained Chromium subprocess per task.
 *
 * The sidecar speaks NDJSON on stdout:
 *   sidecar_ready / browser_launched / step / done / error
 *   → translated to HlEvents below.
 *
 * LLM access uses the OpenAI-compatible API key supplied by the user.
 */

import { mainLogger } from '../../../logger';
import { getDownloadsSettings } from '../../../downloads';
import { register } from '../registry';
import { runCliCapture } from '../cliSpawn';
import { ensureSidecarRuntime, findPython, pythonRuntimeDir, resolveSidecarLauncher, sidecarBinPath, sidecarRuntimeIsCurrent, sidecarVenvPath } from './runtime';
import path from 'node:path';
import { loadOpenAIKey } from '../../../identity/authStore';
import {
  DEFAULT_LLM_BASE_URL,
  DEFAULT_LLM_MODEL,
  DEFAULT_LLM_API_KEY,
  DEFAULT_MAX_STEPS,
} from './defaults';
import type {
  AuthProbe,
  EngineAdapter,
  InstallProbe,
  ParseContext,
  ParseResult,
  SpawnContext,
} from '../types';
import type { HlEvent } from '../../../../shared/session-schemas';

const ID = 'browser-use-agent';
const DISPLAY = 'MyPilot Agent';
const BIN = 'bu-sidecar';

const MAX_PREVIEW = 2000;

function summarizeActions(actions: unknown): string {
  if (!Array.isArray(actions)) return '';
  return actions
    .map((a) => {
      if (!a || typeof a !== 'object') return '';
      const o = a as Record<string, unknown>;
      const name = Object.keys(o).find((k) => k !== 'index');
      if (!name) return '';
      const value = o[name];
      const detail = typeof value === 'object' && value !== null
        ? JSON.stringify(value)
        : String(value ?? '');
      return `${name}(${detail.slice(0, 120)})`;
    })
    .filter(Boolean)
    .join(', ');
}

const browserUseAgentAdapter: EngineAdapter = {
  id: ID,
  displayName: DISPLAY,
  binaryName: BIN,
  metered: false,

  resolveBinary(): string {
    return resolveSidecarLauncher()?.command ?? BIN;
  },

  async probeInstalled(): Promise<InstallProbe> {
    // Bundled runtime wins; then a current provisioned venv; then bu-sidecar
    // on PATH. A stale venv (old sidecar / browser-use 1.0.x) is repaired.
    if (pythonRuntimeDir()) return { installed: true, version: 'bundled' };
    if (sidecarBinPath() && sidecarRuntimeIsCurrent(sidecarVenvPath())) {
      return { installed: true, version: 'bundled' };
    }
    if (findPython()) {
      const ok = await ensureSidecarRuntime();
      if (ok) return { installed: true, version: 'bundled' };
    }
    const r = await runCliCapture('bu-sidecar', ['--help'], 5000).catch(() => null);
    if (r?.ok) return { installed: true, version: 'path' };
    return {
      installed: false,
      error:
        'The MyPilot Agent runtime is missing from this build and no Python 3.11+ interpreter was found. Reinstall MyPilot to use this engine.',
    };
  },

  async probeAuthed(): Promise<AuthProbe> {
    // Ships with a shared public key, so the engine is always usable.
    // A user-supplied key takes over automatically once saved.
    const apiKey = await loadOpenAIKey();
    return { authed: true, via: apiKey ? 'userKey' : 'defaultKey' };
  },

  async openLoginInTerminal(): Promise<{ opened: boolean; error?: string }> {
    return { opened: false, error: 'No login needed — MyPilot runs on the built-in endpoint. Add your own key in Settings → Connections to switch.' };
  },

  wrapPrompt(ctx: SpawnContext): string {
    const lines: string[] = [
      'You are a browser automation agent. Complete the task in the browser.',
      'Save any requested files (report, CSV, screenshot, transcript) to',
      '`./outputs/' + ctx.sessionId + '/` and mention the filename in your final answer.',
    ];
    if (ctx.attachmentRefs.length > 0) {
      lines.push('', 'The user attached these files for this task:');
      for (const a of ctx.attachmentRefs) lines.push(`  - ${a.relPath} (${a.mime}, ${a.size} bytes)`);
    }
    lines.push('', `Task: ${ctx.prompt}`);
    return lines.join('\n');
  },

  buildSpawnArgs(_ctx: SpawnContext, _wrappedPrompt: string): string[] {
    // Bundled runtime is launched as `python -m bu_sidecar`; a venv/PATH install
    // ships its own `bu-sidecar` console script and takes no args.
    // The task text travels via stdin — never argv — so it never shows in
    // process listings and no shell-quoting bugs can eat it.
    return resolveSidecarLauncher()?.args ?? [];
  },

  buildEnv(ctx: SpawnContext, baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const launcher = resolveSidecarLauncher();
    const env = { ...baseEnv, ...(launcher?.env ?? {}) };
    delete env.OPENAI_API_KEY;
    delete env.BU_ROUTER_TOKEN;
    delete env.BU_ROUTER_URL;
    // A user-supplied key always wins; otherwise fall back to the shared
    // public default so the engine works without onboarding.
    env.BU_LLM_API_KEY = ctx.savedApiKey ?? process.env.BU_LLM_API_KEY ?? DEFAULT_LLM_API_KEY;
    env.BU_LLM_BASE_URL = process.env.BU_LLM_BASE_URL ?? DEFAULT_LLM_BASE_URL;
    env.BU_MODEL = ctx.model ?? process.env.BU_MODEL ?? DEFAULT_LLM_MODEL;
    env.BU_MAX_STEPS = String(DEFAULT_MAX_STEPS);
    env.BU_HEADLESS = 'true';
    env.BU_SESSION_ID = ctx.sessionId;
    // Sidecar-managed Chromium lives under the app userData dir so profiles
    // and session recordings persist across launches (cloud-style).
    env.BU_PROFILE_DIR = path.join(ctx.harnessDir, 'profiles', ctx.sessionId);
    env.BU_SESSION_DIR = path.join(ctx.harnessDir, 'runs', ctx.sessionId);
    // Where downloads and produced files are delivered; the app watches this
    // directory and shows its files to the user.
    env.BU_OUTPUT_DIR = path.join(ctx.harnessDir, 'outputs', ctx.sessionId);
    // Chromium-style download folder from Settings → Downloads. The sidecar
    // copies completed browser downloads here as well as to the session outputs.
    env.BU_DOWNLOADS_DIR = getDownloadsSettings().directory;
    env.BU_SEED_SKILLS_DIR = path.join(ctx.harnessDir, 'domain-skills');
    // Pass the previous-turn marker so the sidecar loads the saved agent
    // state (conversation memory) for follow-ups in this session.
    if (ctx.resumeSessionId) env.BU_RESUME_SESSION_ID = ctx.resumeSessionId;
    else delete env.BU_RESUME_SESSION_ID;
    // Let the sidecar talk to the same CDP REPL the browser harness uses so
    // the desktop live view can attach.
    env.BU_CDP_PORT = String(ctx.cdpPort);
    env.BU_TARGET_ID = ctx.targetId;
    return env;
  },

  getStdinPayload(_ctx: SpawnContext, wrappedPrompt: string): string | null {
    return wrappedPrompt;
  },

  parseLine(line: string, ctx: ParseContext): ParseResult {
    let evt: unknown;
    try { evt = JSON.parse(line); } catch { return { events: [] }; }
    if (!evt || typeof evt !== 'object') return { events: [] };
    const e = evt as Record<string, unknown>;
    const type = e.type as string | undefined;
    const events: HlEvent[] = [];
    let terminalDone = false;
    let terminalError: string | undefined;

    if (type === 'sidecar_ready') {
      const sessionId = typeof e.session_id === 'string' && e.session_id ? e.session_id : undefined;
      return { events: [], capturedSessionId: sessionId };
    }

    if (type === 'browser_launched') {
      return { events: [] };
    }

    // Self-healing: the sidecar relaunches a dead browser and re-plans. Surface
    // it rather than letting the run look hung.
    if (type === 'recovering') {
      const reason = typeof e.reason === 'string' ? e.reason : 'browser_unavailable';
      const attempt = typeof e.attempt === 'number' ? e.attempt : 1;
      events.push({
        type: 'notify',
        level: 'info',
        message: `Browser stopped responding — recovering (attempt ${attempt}, ${reason.replace(/_/g, ' ')}).`,
      });
      return { events };
    }

    if (type === 'recovered') {
      const reason = typeof e.reason === 'string' ? e.reason : '';
      events.push({
        type: 'notify',
        level: 'info',
        message: reason === 'budget_exhausted'
          ? 'Browser could not be recovered; stopping after the retry budget.'
          : 'Browser recovered.',
      });
      return { events };
    }

    // Generic notices from the sidecar (skills distilled, long-task notices).
    if (type === 'notify') {
      const message = typeof e.message === 'string' ? e.message : '';
      if (message) {
        events.push({
          type: 'notify',
          level: e.level === 'blocking' ? 'blocking' : 'info',
          message: message.slice(0, MAX_PREVIEW),
        });
      }
      return { events };
    }

    if (type === 'step') {
      ctx.iter++;
      const nextGoal = typeof e.next_goal === 'string' ? e.next_goal : '';
      const memory = typeof e.memory === 'string' ? e.memory : '';
      const evalPrev = typeof e.evaluation_previous_goal === 'string' ? e.evaluation_previous_goal : '';
      const actions = summarizeActions(e.actions);
      const url = typeof e.url === 'string' ? e.url : '';

      const thought = [evalPrev && `Previous: ${evalPrev}`, memory, nextGoal && `Next: ${nextGoal}`]
        .filter(Boolean)
        .join('\n');
      if (thought.trim()) events.push({ type: 'thinking', text: thought });

      if (actions) {
        events.push({
          type: 'tool_call',
          name: 'browser',
          args: { preview: actions, url },
          iteration: ctx.iter,
        });
        events.push({
          type: 'tool_result',
          name: 'browser',
          ok: true,
          preview: actions.slice(0, MAX_PREVIEW),
          ms: 0,
        });
      }

      // Per-step usage delta from the sidecar (tokens since the previous
      // step) — emit immediately so the session ledger meters live rather
      // than only at done. Accumulated on ctx.usageEmitted so the final
      // done event can subtract it and never double-count.
      const stepUsage = e.usage as Record<string, unknown> | undefined;
      if (stepUsage) {
        const inputTokens = typeof stepUsage.input_tokens === 'number' ? stepUsage.input_tokens : 0;
        const outputTokens = typeof stepUsage.output_tokens === 'number' ? stepUsage.output_tokens : 0;
        const cachedInputTokens = typeof stepUsage.cached_input_tokens === 'number' ? stepUsage.cached_input_tokens : 0;
        if (inputTokens > 0 || outputTokens > 0 || cachedInputTokens > 0) {
          const usageModel = typeof stepUsage.model === 'string' && stepUsage.model ? stepUsage.model : ctx.currentModel;
          events.push({
            type: 'turn_usage',
            inputTokens,
            outputTokens,
            cachedInputTokens,
            costUsd: 0,
            model: usageModel,
            source: 'estimated',
          });
          const acc = ctx.usageEmitted
            ?? (ctx.usageEmitted = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 });
          acc.inputTokens += inputTokens;
          acc.outputTokens += outputTokens;
          acc.cachedInputTokens += cachedInputTokens;
        }
      }
      return { events };
    }

    if (type === 'done') {
      ctx.iter++;
      const usage = e.usage as Record<string, unknown> | undefined;
      if (usage) {
        const totalInput = typeof usage.input_tokens === 'number' ? usage.input_tokens : 0;
        const totalOutput = typeof usage.output_tokens === 'number' ? usage.output_tokens : 0;
        const costUsd = typeof usage.cost_usd === 'number' ? usage.cost_usd : 0;
        // Per-step events already reported most tokens — emit only the
        // residual (calls after the last step, e.g. judge/compaction) so
        // additive session roll-ups never double-count. Cost is reported
        // once, here, at run end. Legacy sidecars without per-step usage
        // fall through to full totals (usageEmitted stays unset).
        const emitted = ctx.usageEmitted;
        const inputTokens = Math.max(0, totalInput - (emitted?.inputTokens ?? 0));
        const outputTokens = Math.max(0, totalOutput - (emitted?.outputTokens ?? 0));
        if (inputTokens > 0 || outputTokens > 0 || costUsd > 0) {
          events.push({
            type: 'turn_usage',
            inputTokens,
            outputTokens,
            cachedInputTokens: 0,
            costUsd,
            model: ctx.currentModel,
            source: 'estimated',
          });
        }
      }
      const errors = Array.isArray(e.errors) ? (e.errors as string[]) : [];
      const summary = typeof e.summary === 'string' ? e.summary : '(done)';
      if (errors.length > 0 && /no result/.test(summary)) {
        terminalError = `task_errors: ${errors.join('; ').slice(0, MAX_PREVIEW)}`;
        events.push({ type: 'error', message: terminalError });
      } else {
        terminalDone = true;
        events.push({ type: 'done', summary: summary.slice(0, MAX_PREVIEW), iterations: ctx.iter });
      }
      const doneSessionId = typeof e.session_id === 'string' && e.session_id ? e.session_id : undefined;
      mainLogger.info('browser-use-agent.done', { steps: e.steps, urls: Array.isArray(e.urls) ? (e.urls as unknown[]).length : 0 });
      return { events, terminalDone, terminalError, capturedSessionId: doneSessionId };
    }

    if (type === 'error') {
      terminalError = `sidecar_error: ${typeof e.message === 'string' ? e.message : 'unknown'}`;
      events.push({ type: 'error', message: terminalError });
      return { events, terminalError };
    }

    return { events };
  },
};

register(browserUseAgentAdapter);
