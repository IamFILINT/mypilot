# MyPilot desktop client

The Electron client. See the [repository README](../README.md) for what MyPilot
is and how the auth model works.

## LLM configuration

The app ships preconfigured against a free, public, OpenAI-compatible gateway
(`https://llm.leoguard.ir/v1`, model `freeauto`), so the agent works out of the
box — no sign-up and no subscription. The shared key is intentionally public
and lives in `src/main/hl/engines/browser-use-agent/defaults.ts`.

Override the defaults in any of these ways, in priority order:

| Priority | Mechanism | Variables |
| --- | --- | --- |
| 1 (highest) | User's saved key | Settings → Connections |
| 2 | Environment | `BU_LLM_API_KEY`, `BU_LLM_BASE_URL`, `BU_MODEL` |
| 3 (default) | Built-in shared endpoint | `DEFAULT_*` in `defaults.ts` |

## Development

Requires Node 20 or 22.

```bash
yarn install
yarn start        # electron-forge start
yarn test         # vitest
yarn typecheck    # tsc --noEmit
yarn lint         # eslint
```

Packaging needs `uv` on `PATH` and network access for the headless Chromium
download. `yarn make` runs the `prePackage` hook, which:

1. stages an allowlisted copy of the sidecar and the browser-use library into
   `.forge-stage/` — the dev trees also hold a local venv, real browser profiles,
   and upstream git history, none of which may ship;
2. generates `app-update.yml` from `src/shared/releaseChannel.ts`, failing the
   build if the release owner is unset or points at another repository;
3. builds the bundled Python runtime (`scripts/build-python-runtime.mjs`), which
   is platform-specific and therefore built in CI rather than committed. Set
   `MYPILOT_SKIP_RUNTIME=1` for a quick local package that falls back to system
   Python.

Source locations for the two external trees can be overridden with
`MYPILOT_SIDECAR_SRC`, `MYPILOT_BROWSER_USE_SRC`, and `MYPILOT_STAGE_DIR`.

See [`app/AGENTS.md`](AGENTS.md) for local profile and session-schema notes, and
[`app/docs/`](docs/) for the agent-skill and CI references.

## Licence

MIT — see [`LICENSE`](LICENSE), which retains the upstream Browser Use notice.
