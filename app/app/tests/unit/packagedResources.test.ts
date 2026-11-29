import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import forgeConfig from '../../forge.config';

const appRoot = path.resolve(__dirname, '../..');
const stageDir = path.join(appRoot, '.forge-stage');

type ExtraResource = string | { from: string; to?: string };

function extraResources(): string[] {
  const configured = forgeConfig.packagerConfig?.extraResource as ExtraResource[] | undefined;
  if (!Array.isArray(configured)) {
    throw new Error('Expected packagerConfig.extraResource to be an array');
  }
  return configured.map((entry) => (typeof entry === 'string' ? entry : entry.from));
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(path.relative(stageDir, full));
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

/**
 * The browser-use fork is an external checkout that must sit beside the repo.
 * It is only guaranteed to exist on maintainer machines and in release.yml —
 * contributor forks and plain PR CI do not have it. Skip rather than fail so
 * the suite stays runnable everywhere; the packaging path itself is still
 * covered by release.yml, which always clones the fork first.
 */
const browserUseRoot = path.resolve(
  process.env.MYPILOT_BROWSER_USE_SRC ?? path.join(appRoot, '..', '..', 'browser-use'),
);
const hasBrowserUse = fs.existsSync(path.join(browserUseRoot, 'pyproject.toml'));

describe.skipIf(!hasBrowserUse)('packaged python resources', () => {
  beforeAll(() => {
    execFileSync(process.execPath, [path.join(appRoot, 'scripts/stage-sidecar-resources.mjs')], {
      stdio: 'pipe',
      env: { ...process.env, MYPILOT_BROWSER_USE_SRC: browserUseRoot },
    });
  }, 60_000);

  it('ships the sidecar and browser-use fork from the staged allowlist, not the dev trees', () => {
    const resources = extraResources().map((entry) => path.resolve(entry));
    expect(resources).toContain(path.join(stageDir, 'sidecar'));
    expect(resources).toContain(path.join(stageDir, 'browser-use'));

    // The dev trees must never be an extraResource source: they contain the
    // local venv, real browser profiles, and upstream git history.
    const sidecarDev = path.resolve(appRoot, '..', 'sidecar');
    const forkDev = path.resolve(appRoot, '..', '..', 'browser-use');
    expect(resources).not.toContain(sidecarDev);
    expect(resources).not.toContain(forkDev);
  });

  it('stages the files the python build backends require', () => {
    expect(fs.existsSync(path.join(stageDir, 'sidecar/pyproject.toml'))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, 'sidecar/src/bu_sidecar/__init__.py'))).toBe(true);
    // hatchling reads readme = "README.md" from the fork's pyproject metadata.
    expect(fs.existsSync(path.join(stageDir, 'browser-use/pyproject.toml'))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, 'browser-use/README.md'))).toBe(true);
    expect(fs.existsSync(path.join(stageDir, 'browser-use/browser_use/__init__.py'))).toBe(true);
  });

  it('never stages venvs, browser profiles, sessions, git history, or bytecode', () => {
    const files = listFiles(stageDir);
    expect(files.length).toBeGreaterThan(0);

    const forbidden = files.filter(
      (file) =>
        file.includes(`${path.sep}__pycache__${path.sep}`) ||
        file.endsWith('.pyc') ||
        file.startsWith(`sidecar${path.sep}.venv${path.sep}`) ||
        file.startsWith(`sidecar${path.sep}profiles${path.sep}`) ||
        file.startsWith(`sidecar${path.sep}sessions${path.sep}`) ||
        file.includes(`${path.sep}.git${path.sep}`),
    );
    expect(forbidden).toEqual([]);
  });

  it('stages a payload small enough to ship', () => {
    let bytes = 0;
    for (const file of listFiles(stageDir)) {
      bytes += fs.statSync(path.join(stageDir, file)).size;
    }
    // The dev trees are ~297 MB (235 MB venv + 11 MB profiles + 39 MB .git).
    expect(bytes).toBeLessThan(32 * 1024 * 1024);
  });
});

describe('browser-use dependency pruning', () => {
  it('prunes direct Google deps and the upstream Google extra', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mypilot-prune-'));
    try {
      const sidecar = path.join(root, 'sidecar');
      const fork = path.join(root, 'browser-use');
      const output = path.join(root, 'stage');
      fs.mkdirSync(path.join(sidecar, 'src', 'bu_sidecar'), { recursive: true });
      fs.mkdirSync(path.join(fork, 'browser_use'), { recursive: true });
      fs.writeFileSync(
        path.join(sidecar, 'pyproject.toml'),
        '[tool.uv.sources]\nbrowser-use = { path = "../../browser-use", editable = true }\n',
      );
      fs.writeFileSync(path.join(sidecar, 'src', 'bu_sidecar', '__init__.py'), '');
      fs.writeFileSync(path.join(fork, 'README.md'), 'fixture');
      fs.writeFileSync(path.join(fork, 'browser_use', '__init__.py'), '');
      fs.writeFileSync(
        path.join(fork, 'pyproject.toml'),
        [
          '[project]',
          'dependencies = [',
          '  "pydantic-ai-slim[openai,anthropic,google]==2.66.0",',
          '  "google-genai==2.34.0",',
          ']',
          '',
        ].join('\n'),
      );

      execFileSync(process.execPath, [path.join(appRoot, 'scripts/stage-sidecar-resources.mjs')], {
        stdio: 'pipe',
        env: {
          ...process.env,
          MYPILOT_SIDECAR_SRC: sidecar,
          MYPILOT_BROWSER_USE_SRC: fork,
          MYPILOT_STAGE_DIR: output,
        },
      });

      const stagedFork = fs.readFileSync(path.join(output, 'browser-use', 'pyproject.toml'), 'utf8');
      expect(stagedFork).toContain('pydantic-ai-slim[openai,anthropic]');
      expect(stagedFork).not.toContain('google-genai');
      expect(stagedFork).not.toContain('[google]');

      const stagedSidecar = fs.readFileSync(path.join(output, 'sidecar', 'pyproject.toml'), 'utf8');
      expect(stagedSidecar).toContain('browser-use = { path = "../browser-use" }');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
