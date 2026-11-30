# MyPilot — Current State

**Generated:** 2026-11-30 (full fork-remnant sweep + CI/release/hardening + lint warning cleanup)
**Branch:** `fix/branding-ci-hardening`
**CI:** run `46373409960` — all 7 jobs green, 0 ESLint problems

---

## Test Suite Results

Verified on GitHub Actions (x64) in run `46373409960`, with all 7 jobs green.
Reproduced locally on Android/arm64 where noted.

| Suite | Runner | Result | Count | Notes |
|---|---|---|---|---|
| Unit + Integration | Vitest | PASS | 92 files passed, 2 skipped | zero failures on x64 |
| Python sidecar | pytest | PASS | 23/23 | 1 test file (test_recovery.py) |
| TypeScript typecheck | tsc | PASS | 0 errors | tsc --noEmit |
| ESLint | eslint | PASS | 0 errors | crashes locally (ARM64), fine on x64 |
| db:schema:check | ts-node + vitest | PASS | — | asserts SessionDb schema manifest |
| E2E (Playwright) | ubuntu-24.04 | ✓ PASS | — | no silent skips; falls back to upstream browser-use when `BROWSER_USE_URL` is unset |

The 22 unit failures seen on an Android/arm64 host are environmental, not
code defects: `better-sqlite3` and `node-pty` have no prebuilt bindings for
that platform, and jsdom's `window.localStorage` is inert under Node 26 there.
All of them pass on x64 once the native modules build.

ESLint additionally aborts with SIGILL on ARM64 — `unrs-resolver` ships a
native binary incompatible with this CPU. This is why lint runs in CI rather
than locally.

---

## Architecture

### Desktop (Electron + Vite)
- **Main process:** `src/main/index.ts` (~2266 lines), `src/main/sessions/`, `src/main/hl/engines/`
- **Renderer:** `src/renderer/hub/`, `src/renderer/chat-v2/`
- **Preload bridges:** `src/preload/shell.ts`, `pill.ts`, `popup.ts`, `logs.ts`, `onboarding.ts`
- **Shared types:** `src/shared/session-schemas.ts` (Zod)

### Sidecar (Python)
- **Entry point:** `sidecar/src/bu_sidecar/__init__.py`
- **Recovery:** `sidecar/src/bu_sidecar/recovery.py`
- **Skills:** `sidecar/src/bu_sidecar/skills.py`
- **Tests:** `sidecar/tests/test_recovery.py`

### Engine Adapters
- **Claude Code:** `claude-code/adapter.ts` — `claude -p --output-format stream-json`
- **Codex:** `codex/adapter.ts` — `codex exec --json`
- **BrowserCode:** `browsercode/adapter.ts` — `bcode run --format json`
- **Browser Use Agent:** `browser-use-agent/adapter.ts` — Python sidecar via NDJSON

### Backend (separate repo)
- **BFF:** FastAPI — auth/OTP, rate limiting, quota, plan management
- **Router:** one-api fork — LLM routing/failover, usage ingest
- **Browser-use fork:** separate checkout

---

## Recent Changes (2026-09-30)

### Inherited branding sweep (2026-11-30)
- Replaced remaining first-party `The Browser` / `agentic-browser` strings and the upstream social link with MyPilot branding.
- Removed the embedded upstream PostHog key; remote telemetry now requires a MyPilot-owned `POSTHOG_API_KEY`.
- Added CI-enforced branding guards and a no-key telemetry regression test.

### Bug Fixes
- Fixed 6 critical bugs (session drop, token double-count, wrong binary, no timeout, SystemExit kill)
- Fixed 8 high-severity issues (resource leaks, lifecycle, blocking I/O, Windows support)
- Fixed 16 medium issues (security hardening, path traversal, XSS, ANSI injection)
- Fixed 15 low issues (dead code, duplicate tests, stale refs)

### CI: workflows had never run

Both workflows were committed under `app/.github/workflows/`. GitHub only
reads `<repo-root>/.github/workflows/`, so it registered zero workflows and
the repository had no CI, no release pipeline, no dependabot and no
CODEOWNERS enforcement. Moving them to the root exposed a second layer of
bugs: every path assumed the Electron app lived at `app/`, but it lives at
`app/app/`, and `app/package.json` / `app/yarn.lock` do not exist. Both the
workflows and `app/docker/linux.Dockerfile` assumed the flatter layout and
were repaired. See [CI.md](CI.md) for the corrected paths.

### CI Improvements
- Added Python sidecar pytest job
- Added e2e Playwright job
- Removed stale nested CI workflow
- Removed duplicate lockfile (package-lock.json)

### Security
- Fixed path traversal in sessions:download-output
- Fixed ANSI injection in streamToTerm
- Fixed XSS in HtmlBlock and Markdown
- Tightened IPC validation
- Guarded env var fallback to non-production

---

## Known Gaps

- `src/main/index.ts` is 2266 lines — needs splitting
- No i18n infrastructure
- Live view only for BYOK engines, not MyPilot Agent
- macOS builds are unsigned

Resolved since the first sweep:

- ~~No preload bridge tests in CI~~ — 24 added across `preload-shell.test.ts`
  and `preload-bridges.test.ts`, in the `unit` job.
- ~~No coverage gate enforced~~ — enforced in `unit` as a regression gate;
  see the threshold note in [CI.md](CI.md).
- ~~Inherited fork branding in first-party surfaces~~ — replaced in docs,
  visual QA, Sentry, and telemetry; CI guards reintroduction.

Still open, and both are external rather than code problems:

- **E2E never runs until `BROWSER_USE_FORK_URL` is set.** The repository
  currently has zero variables and zero secrets. The private browser-use fork
  is required by the forge `prePackage` staging step, so without it no
  packaged app can be produced anywhere — CI or locally.
- **The release pipeline has still never been executed.** Its paths are now
  correct against the real layout and verified by existence checks, but the
  first `workflow_dispatch` is the only true test.
