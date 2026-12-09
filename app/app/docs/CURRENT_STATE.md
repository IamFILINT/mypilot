# MyPilot — Current State

**Generated:** 2026-12-08 (single-engine BYOK migration — browser-use-agent only)
**Branch:** `feat/browser-use-byok`
**CI:** pending (run on push)

---

## Test Suite Results

Tests were last verified on GitHub Actions (x64) in run `46378535739` before
this migration. This branch has NOT yet been re-verified — run CI after push.

| Suite | Runner | Last known | Notes |
|---|---|---|---|
| Unit + Integration | Vitest | pending | Rewritten for single engine; not yet executed on CI |
| Python sidecar | pytest | pending | `build_llm()` defaults changed |
| TypeScript typecheck | tsc | pending | `providerId`/`routerUrl` removed from `SpawnContext` |
| ESLint | eslint | pending | Stale imports removed |
| db:schema:check | ts-node + vitest | pending | Unchanged |
| E2E (Playwright) | ubuntu-24.04 | pending | Unchanged |

Android/arm64 note (unchanged): `better-sqlite3`, `node-pty`, and `unrs-resolver`
have no usable ARM64 prebuilt binaries, so unit tests and ESLint must run on
x64 CI. This is environmental, not a code defect.

---

## Architecture

### Desktop (Electron + Vite)
- **Main process:** `src/main/index.ts`, `src/main/sessions/`, `src/main/hl/engines/`
- **Renderer:** `src/renderer/hub/`, `src/renderer/chat-v2/`
- **Preload bridges:** `src/preload/shell.ts`, `pill.ts`, `popup.ts`, `logs.ts`, `onboarding.ts`
- **Shared types:** `src/shared/session-schemas.ts` (Zod)

### Sidecar (Python)
- **Entry point:** `sidecar/src/bu_sidecar/__init__.py`
- **Recovery:** `sidecar/src/bu_sidecar/recovery.py`
- **Skills:** `sidecar/src/bu_sidecar/skills.py`
- **Tests:** `sidecar/tests/test_recovery.py`

### Engine Adapters (single engine)
- **MyPilot Agent:** `src/main/hl/engines/browser-use-agent/adapter.ts` — Python sidecar via NDJSON
- **Default endpoint:** `https://llm.leoguard.ir/v1` (public, shared), model `freeauto`
- **Defaults module:** `src/main/hl/engines/browser-use-agent/defaults.ts`

Removed engines (deleted): `claude-code/`, `codex/`, `browsercode/` — and their
adapters, login helpers, stdin variants, and model pickers.

### Credential store
- `src/main/identity/authStore.ts` — OpenAI-compatible key only (save/load/delete/status)
- `src/main/identity/onboardingHandlers.ts` — probes the same endpoint the agent uses

### Backend (separate repo)
- **BFF:** FastAPI — auth/OTP, rate limiting, quota, plan management
- **Router:** one-api fork — LLM routing/failover, usage ingest
- **Browser-use fork:** separate checkout

---

## Changes in this branch

### Single-engine BYOK migration (2026-12-08)
- Registry exposes only `browser-use-agent`; `DEFAULT_ENGINE_ID` updated.
- Removed `providerId` and `routerUrl` from `SpawnContext` (were undefined free vars — compile error).
- `runEngine.ts` spawn log now reports `BU_LLM_API_KEY` / `BU_LLM_BASE_URL` instead of Anthropic flags.
- `AuthProbe` gained optional `via` field (`userKey` | `defaultKey`).
- Adapter falls back to the shared public endpoint/key when no user key is saved.
- Sidecar `build_llm()` defaults to `https://llm.leoguard.ir/v1` / `freeauto`.
- Removed WhatsApp/channel subsystem (`src/main/channels/`).
- Removed `setClaudeSessionId`/`getClaudeSessionId` aliases from SessionManager.
- Stale test references (`codex`, `browsercode`, `whatsapp`, `claude-code`) updated or deleted.
- READMEs updated for the single engine and the shared endpoint.

### UI sync for shared-endpoint defaults (2026-12-08)
- Non-secret LLM defaults extracted to `src/shared/llmDefaults.ts` so main + renderer stay in sync.
- Onboarding step renamed "OpenAI API key" → "Connect your AI"; shows shared endpoint prominently; API key is now optional (Skip / Continue without key).
- Settings → Connections renamed "OpenAI API key" → "AI connection"; shared endpoint shown as active default card, user key optional.
- Onboarding + ConnectionsPane tests updated to assert shared-endpoint default and optional BYOK.
- CSP allowlist covers `llm.leoguard.ir`.

### Inherited branding sweep (2026-11-30)
- Replaced remaining first-party `The Browser` / `agentic-browser` strings and the upstream social link with MyPilot branding.
- Removed the embedded upstream PostHog key; remote telemetry now requires a MyPilot-owned `POSTHOG_API_KEY`.
- Added CI-enforced branding guards and a no-key telemetry regression test.

---

## Known Gaps

- `src/main/index.ts` is large — needs splitting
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

- **E2E depends on a browser-use source checkout.** CI falls back to the
  public upstream source when `BROWSER_USE_URL` is unset; a private fork can
  still be supplied through that variable for parity with production builds.
- **Tag-based prereleases require the prerelease suffix in `package.json`.**
  Manual `workflow_dispatch` prereleases bypass that version gate.