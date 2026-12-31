"""Browser-use agent sidecar.

Runs one agent task per invocation, emitting NDJSON events on stdout:
  {"type":"sidecar_ready"}                    - sidecar started
  {"type":"browser_launched","cdp_url":...}    - Chromium up, CDP endpoint known
  {"type":"step", ...}                        - one agent step
  {"type":"done", ...}                        - final result + usage
  {"type":"error", "message":...}             - terminal error

Config arrives via env vars (BU_*), never argv, so nothing sensitive
appears in process listings.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any

# Silence noisy libs before any import that may log on import.
os.environ.setdefault("ANONYMIZED_TELEMETRY", "false")
for _name in ("httpx", "cdp_use", "browser_use", "patchright"):
    logging.getLogger(_name).setLevel(logging.WARNING)

MAX_TEXT = 4000


def profile_dir() -> Path:
    return Path(env("BU_PROFILE_DIR", default="./profiles/default"))


def session_dir() -> Path:
    return Path(env("BU_SESSION_DIR", default="./sessions/current"))


def seed_skills_dir() -> Path | None:
    raw = env("BU_SEED_SKILLS_DIR")
    if not raw:
        return None
    p = Path(raw)
    return p if p.is_dir() else None


def output_dir() -> Path:
    """Directory the app watches and shows to the user as session outputs."""
    raw = env("BU_OUTPUT_DIR")
    if raw:
        return Path(raw)
    sid = env("BU_SESSION_ID", default="current") or "current"
    return Path("outputs") / sid


def task_url(task: str) -> str:
    """First http(s) URL mentioned in the task, if any."""
    m = re.search(r'(https?://[^\s\)\]>,;"]+)', task, flags=re.I)
    return m.group(1) if m else ""


STATE_FILENAME = "agent_state.json"


def state_file() -> Path:
    """Per-session browser-use AgentState saved between turns."""
    return session_dir() / STATE_FILENAME


def _load_resume_state() -> tuple[Any, str]:
    """Return (AgentState, last_url) from the previous turn, or (None, '').

    Only loads when the app asked to resume this session (BU_RESUME_SESSION_ID
    is set); a fresh run or a rerun ignores any leftover state file.
    """
    resume_id = env("BU_RESUME_SESSION_ID")
    if not resume_id:
        return None, ""
    path = state_file()
    if not path.is_file():
        return None, ""
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        saved_session = str(payload.get("session_id") or "")
        current = env("BU_SESSION_ID") or resume_id
        if saved_session and saved_session != current:
            return None, ""
        raw_state = payload.get("agent_state")
        if not raw_state:
            return None, ""
        from browser_use.agent.views import AgentState

        state = AgentState.model_validate(raw_state)
        state.stopped = False
        state.paused = False
        return state, str(payload.get("last_url") or "")
    except Exception as exc:
        logging.getLogger("bu_sidecar").warning("resume.state_load_failed: %s", exc)
        return None, ""


def _save_resume_state(agent_state: Any, last_url: str) -> None:
    """Persist the agent's state so the next turn in this session remembers it."""
    if agent_state is None:
        return
    try:
        path = state_file()
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "version": 1,
            "session_id": env("BU_SESSION_ID") or "",
            "updated_at": time.time(),
            "last_url": last_url,
            "agent_state": agent_state.model_dump(mode="json"),
        }
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except Exception as exc:
        logging.getLogger("bu_sidecar").warning("resume.state_save_failed: %s", exc)


def _output_snapshot(out_dir: Path) -> dict[str, tuple[int, int]]:
    """Map output filenames to (mtime_ns, size) so a run can spot new files."""
    snap: dict[str, tuple[int, int]] = {}
    try:
        for path in out_dir.iterdir():
            try:
                if path.is_file():
                    st = path.stat()
                    snap[path.name] = (st.st_mtime_ns, st.st_size)
            except OSError:
                continue
    except OSError:
        pass
    return snap


def _copy_to_downloads_dir(files: list[str], dest_dir: Path) -> list[Path]:
    """Copy completed browser downloads into the user's download folder."""
    copied: list[Path] = []
    try:
        dest_dir.mkdir(parents=True, exist_ok=True)
    except Exception:
        return copied
    resolved_dest = dest_dir.resolve()
    seen: set[Path] = set()
    for raw in files:
        try:
            src = Path(raw)
            if not src.is_file():
                continue
            resolved_src = src.resolve()
            if resolved_src in seen:
                continue
            seen.add(resolved_src)
            if resolved_src.parent == resolved_dest:
                continue
            dest = resolved_dest / src.name
            if dest.exists():
                if dest.resolve() == src.resolve():
                    continue
                stem, suffix = dest.stem, dest.suffix
                n = 1
                while dest.exists():
                    dest = resolved_dest / f"{stem} ({n}){suffix}"
                    n += 1
            shutil.copy2(src, dest)
            copied.append(dest)
        except Exception:
            continue
    return copied


def _deliver_files(history: Any, out_dir: Path) -> list[Path]:
    """Copy files referenced by the run into out_dir; return their paths."""
    candidates: list[str] = []

    def add(raw: Any) -> None:
        if isinstance(raw, str) and raw.strip():
            candidates.append(raw.strip())

    try:
        for result in history.action_results() or []:
            for attachment in getattr(result, "attachments", None) or []:
                add(attachment)
    except Exception:
        pass
    try:
        for action in history.model_actions() or []:
            if not isinstance(action, dict):
                continue
            for payload in action.values():
                if isinstance(payload, dict):
                    files = payload.get("files_to_display")
                    if isinstance(files, list):
                        for name in files:
                            add(name)
    except Exception:
        pass

    resolved_out = out_dir.resolve()
    delivered: list[Path] = []
    for raw in candidates:
        try:
            path = Path(raw)
            resolved = path.resolve() if path.is_absolute() else (Path.cwd() / path).resolve()
            if not resolved.is_file():
                continue
            try:
                resolved.relative_to(resolved_out)
                dest = resolved
            except ValueError:
                dest = resolved_out / resolved.name
                if dest.exists() and dest.stat().st_size == resolved.stat().st_size:
                    pass
                else:
                    if dest.exists():
                        stem, suffix = dest.stem, dest.suffix
                        n = 2
                        while dest.exists():
                            dest = resolved_out / f"{stem} ({n}){suffix}"
                            n += 1
                    try:
                        shutil.copy2(resolved, dest)
                    except Exception:
                        continue
        except Exception:
            continue
        if dest not in delivered:
            delivered.append(dest)
    return delivered


def emit(obj: dict[str, Any]) -> None:
    """Write one NDJSON event to stdout and flush immediately."""
    try:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False, default=str) + "\n")
        sys.stdout.flush()
    except (BrokenPipeError, ValueError):
        sys.exit(0)


def env(name: str, *, default: str | None = None) -> str | None:
    val = os.environ.get(name)
    if val is None or val == "":
        return default
    return val


class SidecarError(Exception):
    pass


async def run() -> None:
    parser = argparse.ArgumentParser(prog="bu-sidecar")
    parser.add_argument("--task", help="Task text (or read from BU_TASK env / stdin)")
    args, _unknown = parser.parse_known_args()

    task = args.task or env("BU_TASK")
    if not task:
        task = sys.stdin.read().strip()
    if not task:
        raise SidecarError("missing_task")

    session_id = env("BU_SESSION_ID") or ""
    ready: dict[str, Any] = {"type": "sidecar_ready", "pid": os.getpid()}
    if session_id:
        ready["session_id"] = session_id
    emit(ready)

    # Import after sidecar_ready so import failures surface as NDJSON
    # events instead of tracebacks the parent can't parse.
    try:
        from browser_use import Agent
    except Exception as exc:
        emit({"type": "error", "message": f"import_failed: {exc}"})
        return

    from .recovery import run_with_recovery
    from .skills import distill_skill, skill_payload_for_run

    llm = build_llm()
    agent_llm_timeout, agent_step_timeout = _agent_timeouts()
    agent_options = _agent_options()
    skill_text = skill_payload_for_run(task, task_url(task), profile_dir(), seed_skills_dir())
    # State saved by an earlier turn in this session (only when the app asked
    # to resume). Gives the model the earlier prompts, steps, plan and results.
    saved_state, resume_url = _load_resume_state()

    def _make_agent(browser: Any, prior_state: Any) -> Any:
        state = prior_state if prior_state is not None else saved_state
        is_resume = prior_state is None and saved_state is not None
        kwargs: dict[str, Any] = {
            "task": task,
            "llm": llm,
            "browser": browser,
            "llm_timeout": agent_llm_timeout,
            "step_timeout": agent_step_timeout,
            **agent_options,
        }
        if skill_text:
            kwargs["extend_system_message"] = skill_text
        if state is not None:
            # Carry the file system, failure counters, and the rest of the agent
            # state onto the new browser. browser-use cannot resume a reasoning
            # loop onto a different browser, so the agent re-plans; artifacts it
            # already wrote and the profile's logins survive.
            try:
                kwargs["injected_agent_state"] = state
            except Exception:
                pass
        agent = Agent(**kwargs)
        if is_resume:
            # Continue the conversation: append this turn as a follow-up task
            # and reopen the page the last turn finished on.
            try:
                agent.add_new_task(task)
                agent.state.follow_up_task = False
                if resume_url:
                    agent.initial_actions = agent._convert_initial_actions(
                        [{"navigate": {"url": resume_url, "new_tab": False}}]
                    )
            except Exception as exc:
                logging.getLogger("bu_sidecar").warning("resume.attach_failed: %s", exc)
        return agent

    def _on_attempt_ready(agent: Any, browser: Any) -> None:
        # Report the CDP endpoint as soon as the browser starts so the desktop
        # client can attach its embedded live view. Re-attached per attempt
        # because each attempt gets its own browser. The wildcard listener
        # fires on every browser event, so emit each CDP url only once.
        last_cdp_url: dict[str, str | None] = {"url": None}

        async def _on_browser_start(_event: Any) -> None:
            try:
                url = browser.cdp_url
                if url and url != last_cdp_url["url"]:
                    last_cdp_url["url"] = url
                    emit({"type": "browser_launched", "cdp_url": url})
            except (Exception, SystemExit):
                pass

        try:
            browser.event_bus.on("*", _on_browser_start)
        except Exception:
            pass

        # Fresh per attempt, so the step usage deltas stay relative to that
        # attempt's own LLM calls and the client can sum them across attempts.
        attach_step_stream(agent)

    max_relaunches = 1
    raw_relaunches = env("BU_MAX_RELAUNCHES")
    if raw_relaunches:
        try:
            max_relaunches = max(0, int(raw_relaunches))
        except ValueError:
            pass

    base_max_steps = int(env("BU_MAX_STEPS", default="50"))
    restored_steps = (
        int(getattr(saved_state, "n_steps", 0) or 0) if saved_state is not None else 0
    )
    out_dir = output_dir()
    try:
        out_dir.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    outputs_before = _output_snapshot(out_dir)

    outcome = await run_with_recovery(
        make_agent=_make_agent,
        build_browser=build_browser,
        on_attempt_ready=_on_attempt_ready,
        read_totals=_usage_totals,
        emit=emit,
        max_relaunches=max_relaunches,
        max_steps=base_max_steps + restored_steps,
    )
    history = outcome.history
    urls = [str(u) for u in (history.urls() or []) if u]
    last_url = urls[-1] if urls else ""
    _save_resume_state(outcome.state, last_url)

    # Cumulative across attempts: the desktop subtracts what it already metered
    # from these totals and clamps at zero, so a per-attempt total would drop
    # every token spent after a relaunch.
    usage_payload: dict[str, Any] = outcome.usage_payload

    delivered = _deliver_files(history, out_dir) if out_dir.is_dir() else []
    seen = {path.resolve() for path in delivered}
    for name, meta in sorted(_output_snapshot(out_dir).items()):
        if outputs_before.get(name) == meta:
            continue
        path = (out_dir / name).resolve()
        if path not in seen:
            seen.add(path)
            delivered.append(path)
    rel_paths = [
        f"outputs/{session_id}/{path.name}" if session_id else f"outputs/{path.name}"
        for path in delivered
    ]
    downloads_dir_raw = env("BU_DOWNLOADS_DIR")
    if downloads_dir_raw and delivered:
        saved_downloads = _copy_to_downloads_dir(
            [str(p) for p in delivered], Path(downloads_dir_raw)
        )
        if saved_downloads:
            logging.getLogger("bu_sidecar").info(
                "downloads.saved %s",
                ", ".join(str(p) for p in saved_downloads),
            )
    final_text = (history.final_result() or "").strip()
    if rel_paths:
        if not final_text:
            final_text = "Task completed. Saved the requested file(s)."
        final_text += "\n\nFiles saved to:\n" + "\n".join(f"- {p}" for p in rel_paths)
    final = final_text or "(no result)"
    try:
        distill_skill(
            profile_dir(),
            task,
            str(final),
            url=last_url,
            action_names=history.action_names() or [],
            was_successful=not (history.errors() or []),
        )
    except Exception:
        pass
    done: dict[str, Any] = {
        "type": "done",
        "summary": str(final)[:MAX_TEXT],
        "steps": history.number_of_steps(),
        "attempts": outcome.attempts,
        "usage": usage_payload,
        "urls": urls[:50],
        "errors": [str(e) for e in (history.errors() or []) if e][:20],
    }
    if session_id:
        done["session_id"] = session_id
    if rel_paths:
        done["files"] = rel_paths
    emit(done)


# Default OpenAI-compatible gateway. This endpoint is public and shared by
# every install of MyPilot, so the agent works with no sign-up and no
# subscription. All three values are overridable via env vars, and a
# user-supplied key saved in the app always takes precedence.
DEFAULT_BASE_URL = "https://llm.leoguard.ir/v1"
DEFAULT_MODEL = "combo/auto-general"

# Ordered model chain used for the "mypilot/auto" alias and as an automatic
# fallback behind the gateway's own auto-routing combo. Every LLM call tries
# these in order and uses the first one that returns a completion.
# Override with BU_MODEL_FALLBACKS (comma-separated) when BU_MODEL names a
# concrete model, or by changing this constant for a new default combo.
DEFAULT_MODEL_CHAIN: tuple[str, ...] = (
    "combo/auto-general",
    "llm7/gemma4:31b",
    "llm7/gpt-oss:20b",
    "llm7/minimax-m2.7",
    "llm7/mistral-Nemo-Instruct-2407",
    "nr/glm-5.3-flash-free",
    "nr/mistral-medium-free",
    "nr/nemotron-3-ultra-free",
    "nr/mimo-v2.6-flash-free",
    "nr/muse-spark-1.3-contributor-free",
    "apisfreellm/free-ai",
    "ovh/gpt-oss-120b",
    "ovh/Qwen3.5-397B-A17B",
    "ovh/DeepSeek-V4.1-Flash-1017",
    "ovh/Qwen3.6-27B",
    "ovh/Meta-Llama-3_3-70B-Instruct",
)


class FallbackChatModel:
    """browser-use BaseChatModel-compatible wrapper for a model combo.

    Tries underlying clients in order on any provider error (HTTP 4xx/5xx,
    rate limit, timeout, connection reset, malformed response) or empty
    completion. The model that answered last is tried first on the next call,
    and a model that just failed is put on a short cooldown so one broken
    provider does not add its timeout to every single step. Client creation is
    lazy (see _LazyModelClient) so a run does not build 16 HTTP clients up
    front. browser-use registers this wrapper with its token cost service and
    reads ``model`` / ``provider`` / ``name`` from it.
    """

    _verified_api_keys = False

    def __init__(
        self,
        clients: list[Any],
        combo_name: str,
        *,
        max_attempts: int | None = None,
        cooldown_s: float | None = None,
        timeout_s: float | None = None,
        clock: Any = time.monotonic,
    ) -> None:
        self._clients = clients
        self._preferred = 0
        self._clock = clock
        self._cooldown_until: dict[int, float] = {}
        if max_attempts is None:
            try:
                max_attempts = max(1, int(env("BU_LLM_MAX_ATTEMPTS", default="2") or "2"))
            except ValueError:
                max_attempts = 2
        if cooldown_s is None:
            try:
                cooldown_s = max(0.0, float(env("BU_LLM_COOLDOWN", default="120") or "120"))
            except ValueError:
                cooldown_s = 120.0
        self._max_attempts = max(1, max_attempts)
        self._cooldown_s = cooldown_s
        self._timeout_s = timeout_s
        self.model = combo_name
        self.provider = "openai"
        self.base_url = getattr(clients[0], "base_url", None) if clients else None
        self._logger = logging.getLogger("bu_sidecar")

    @property
    def name(self) -> str:
        return self.model

    @property
    def model_name(self) -> str:
        return self.model

    def _notify_fallback(self, next_model: str | None, message: str) -> None:
        if next_model:
            emit(
                {
                    "type": "notify",
                    "level": "info",
                    "message": f"{message}; trying {next_model}.",
                }
            )

    def _run_client(self, client: Any, messages: Any, output_format: Any, **kwargs: Any) -> Any:
        coro = client.ainvoke(messages, output_format, **kwargs)
        if self._timeout_s and self._timeout_s > 0:
            return asyncio.wait_for(coro, timeout=self._timeout_s)
        return coro

    async def ainvoke(self, messages: Any, output_format: Any = None, **kwargs: Any) -> Any:
        now = self._clock()
        order = [self._preferred] + [
            i for i in range(len(self._clients)) if i != self._preferred
        ]
        eligible = [i for i in order if self._cooldown_until.get(i, 0.0) <= now]
        if not eligible:
            # Everything is cooling down; clear the slate so a call still has a
            # chance to recover instead of failing without contacting anyone.
            self._cooldown_until.clear()
            eligible = order
        attempts = eligible[: self._max_attempts]
        last_exc: Exception | None = None
        for pos, idx in enumerate(attempts):
            client = self._clients[idx]
            next_idx = attempts[pos + 1] if pos + 1 < len(attempts) else None
            next_model = self._clients[next_idx].model if next_idx is not None else None
            try:
                result = await self._run_client(client, messages, output_format, **kwargs)
            except Exception as exc:
                last_exc = exc
                if self._cooldown_s > 0:
                    self._cooldown_until[idx] = self._clock() + self._cooldown_s
                self._logger.warning(
                    "llm.fallback model=%s failed=%s: %s",
                    client.model,
                    type(exc).__name__,
                    exc,
                )
                self._notify_fallback(next_model, f"Model {client.model} failed")
                continue
            completion = str(getattr(result, "completion", "") or "")
            if output_format is None and not completion.strip():
                last_exc = SidecarError(f"empty_completion: {client.model}")
                if self._cooldown_s > 0:
                    self._cooldown_until[idx] = self._clock() + self._cooldown_s
                self._logger.warning(
                    "llm.fallback model=%s returned empty completion", client.model
                )
                self._notify_fallback(next_model, f"Model {client.model} returned no text")
                continue
            self._cooldown_until.pop(idx, None)
            self._preferred = idx
            return result
        if last_exc is not None:
            raise last_exc
        raise SidecarError("no_llm_models_configured")


def _model_chain(requested: str) -> list[str]:
    """Resolve the ordered list of concrete model ids for one agent run."""
    # Legacy/default aliases and the gateway auto-combo resolve to the
    # ordered chain (auto-combo first, then direct fallbacks).
    if requested in ("mypilot/auto", "combo/mypilot", "freeauto", "combo/auto-general"):
        chain = list(DEFAULT_MODEL_CHAIN)
    else:
        chain = [requested]
        extra = env("BU_MODEL_FALLBACKS", default="") or ""
        chain += [m.strip() for m in extra.split(",") if m.strip()]
    # De-duplicate while preserving order.
    seen: list[str] = []
    for model in chain:
        if model and model not in seen:
            seen.append(model)
    return seen


def _llm_timeout_s() -> float:
    """Per-request timeout for one gateway model call (seconds).

    The free gateway's auto-routed models can take 60-100s to answer a full
    browser-use prompt (the non-streaming response arrives all at once). A
    60s cap aborted healthy calls, which then cascaded through every fallback
    model and looked like a broken model/endpoint.
    """
    try:
        timeout = float(env("BU_LLM_TIMEOUT", default="120") or "120")
    except ValueError:
        timeout = 120.0
    return timeout if timeout > 0 else 120.0


def _agent_timeouts() -> tuple[int, int]:
    """(llm_timeout, step_timeout) for browser-use's Agent wrappers.

    browser-use defaults llm_timeout to 75s and step_timeout to 180s. Those
    wrap the whole FallbackChatModel attempt (all fallback models plus their
    own timeouts), so they must stay above one call's timeout budget.
    """
    try:
        attempts = max(1, int(env("BU_LLM_MAX_ATTEMPTS", default="2") or "2"))
    except ValueError:
        attempts = 2
    default_llm_timeout = max(120, int(_llm_timeout_s() * attempts) + 30)
    try:
        llm_timeout = int(
            env("BU_LLM_AGENT_TIMEOUT", default=str(default_llm_timeout))
            or default_llm_timeout
        )
    except ValueError:
        llm_timeout = default_llm_timeout
    default_step_timeout = max(180, llm_timeout + 60)
    try:
        step_timeout = int(
            env("BU_STEP_TIMEOUT", default=str(default_step_timeout))
            or default_step_timeout
        )
    except ValueError:
        step_timeout = default_step_timeout
    return max(1, llm_timeout), max(1, step_timeout)


def _env_flag(name: str, *, default: bool) -> bool:
    raw = env(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _env_int(name: str, *, default: int, minimum: int = 1) -> int:
    try:
        return max(minimum, int(env(name, default=str(default)) or default))
    except ValueError:
        return default


def _agent_options() -> dict[str, Any]:
    """Agent options tuned for fast, reliable steps over the shared gateway.

    browser-use defaults to sending a screenshot, a judge call and a planning
    pass on every step. Over the shared gateway those extra calls made each
    step slow enough to hit request timeouts. Defaults keep requests small;
    the BU_* env vars restore the full behaviour when needed.
    """
    flash = _env_flag("BU_FLASH_MODE", default=True)
    return {
        "use_vision": _env_flag("BU_USE_VISION", default=False),
        "flash_mode": flash,
        "use_thinking": _env_flag("BU_USE_THINKING", default=not flash),
        "use_judge": _env_flag("BU_USE_JUDGE", default=False),
        "enable_planning": _env_flag("BU_ENABLE_PLANNING", default=False),
        "max_failures": _env_int("BU_MAX_FAILURES", default=3),
    }


def _build_model_client(model_name: str, token: str, base_url: str) -> Any:
    from browser_use import ChatOpenAI

    timeout = _llm_timeout_s()
    try:
        max_retries = max(0, int(env("BU_LLM_MAX_RETRIES", default="0") or "0"))
    except ValueError:
        max_retries = 0
    return ChatOpenAI(
        model=model_name,
        api_key=token,
        base_url=base_url,
        timeout=timeout,
        max_retries=max_retries,
    )


class _LazyModelClient:
    """Creates the real ChatOpenAI client only when this model is first tried.

    Building every fallback client up front instantiated a dozen HTTP clients
    at process start for models a healthy run never touches.
    """

    def __init__(self, model_name: str, token: str, base_url: str) -> None:
        self.model = model_name
        self.provider = "openai"
        self.base_url = base_url
        self._token = token
        self._base_url = base_url
        self._client: Any = None

    @property
    def name(self) -> str:
        return self.model

    @property
    def model_name(self) -> str:
        return self.model

    def _ensure(self) -> Any:
        if self._client is None:
            self._client = _build_model_client(self.model, self._token, self._base_url)
        return self._client

    async def ainvoke(self, messages: Any, output_format: Any = None, **kwargs: Any) -> Any:
        return await self._ensure().ainvoke(messages, output_format, **kwargs)


def build_llm():
    """Build the OpenAI-compatible LLM used by the agent.

    BYOK is the only supported path: the app injects the user's API key as
    ``BU_LLM_API_KEY`` (or the shared public default when the user has not
    supplied one). An OpenAI-compatible router URL may also be supplied for
    self-hosting, but it is never required for BYOK.
    """
    token = env("BU_LLM_API_KEY") or env("BU_ROUTER_TOKEN")
    base_url = env("BU_LLM_BASE_URL") or env("BU_ROUTER_URL") or DEFAULT_BASE_URL
    if not token:
        raise SidecarError("missing_api_key")
    if not base_url:
        raise SidecarError("missing_api_base_url")

    requested = env("BU_MODEL", default=DEFAULT_MODEL) or DEFAULT_MODEL
    chain = _model_chain(requested)
    clients = [_LazyModelClient(name, token, base_url) for name in chain]
    if len(clients) == 1:
        return clients[0]
    return FallbackChatModel(clients, combo_name=requested)


def build_browser() -> Any:
    """Stealth Chromium subprocess per task via the v4 engine.

    - executable: patchright's patched Chromium when installed, else the
      engine falls back to its own managed Chromium.
    - user_data_dir: per-profile persistent dir so logins survive tasks
      (cloud-style profiles).
    - record_video_dir: per-session dir so every task ships a recording.
    """
    from browser_use import Browser

    prof_dir = profile_dir()
    sess_dir = session_dir()
    prof_dir.mkdir(parents=True, exist_ok=True)
    recordings = sess_dir / "recordings"
    recordings.mkdir(parents=True, exist_ok=True)
    out_dir = output_dir()
    out_dir.mkdir(parents=True, exist_ok=True)

    kwargs: dict[str, Any] = {
        "headless": (env("BU_HEADLESS", default="true") or "true").lower() in ("1", "true", "yes"),
        "user_data_dir": str(prof_dir),
        "record_video_dir": str(recordings),
        "downloads_path": str(out_dir),
        "accept_downloads": True,
        "no_viewport": True,
    }
    executable = resolve_patchright_chromium()
    if executable:
        kwargs["executable_path"] = executable

    # Keep the sidecar bootable if a mismatched browser-use runtime is ever
    # provisioned despite the pinned dep and drops an optional keyword.
    optional = ("record_video_dir", "downloads_path", "accept_downloads")
    while True:
        try:
            return Browser(**kwargs)
        except TypeError as exc:
            message = str(exc)
            removed = False
            for key in optional:
                if key in kwargs and key in message:
                    kwargs.pop(key, None)
                    removed = True
                    break
            if not removed:
                raise


def _chrome_binary(root: Path) -> Path | None:
    """Chromium binary inside a playwright-style install dir.

    Handles the layouts playwright/patchright use per-OS:
      linux:   chrome-linux/chrome, chrome-linux64/chrome
      windows: chrome-win/chrome.exe, chrome-win64/chrome.exe
      macos:   chrome-mac/Google Chrome for Testing.app/Contents/MacOS/...
    """
    exe = ".exe" if sys.platform.startswith("win") else ""
    for rel in (
        Path("chrome-linux") / f"chrome{exe}",
        Path("chrome-linux64") / f"chrome{exe}",
        Path("chrome-win") / f"chrome{exe}",
        Path("chrome-win64") / f"chrome{exe}",
        Path("chrome-mac")
        / "Google Chrome for Testing.app"
        / "Contents"
        / "MacOS"
        / "Google Chrome for Testing",
        Path("chrome-mac") / "Chromium.app" / "Contents" / "MacOS" / "Chromium",
    ):
        candidate = root / rel
        if candidate.exists():
            return candidate
    return None


def _playwright_cache_dirs() -> list[Path]:
    """playwright/patchright browser cache dirs, per-OS, env override first."""
    home = Path.home()
    candidates: list[Path] = []
    override = env("PLAYWRIGHT_BROWSERS_PATH")
    if override:
        candidates.append(Path(override))
    candidates += [
        home / ".cache" / "ms-playwright",  # linux
        home / "Library" / "Caches" / "ms-playwright",  # macos
        home / "AppData" / "Local" / "ms-playwright",  # windows
    ]
    return [c for c in candidates if c.is_dir()]


def resolve_patchright_chromium() -> str | None:
    """Locate a stealth-patched Chromium, if installed.

    patchright stores browsers under ~/.cache/ms-playwright (same layout
    as playwright). BU_PATCHRIGHT_FIRST=false skips the patchright
    preference so the engine uses its own managed Chromium.
    """
    override = env("BU_CHROMIUM_PATH")
    if override:
        return override if Path(override).exists() else None

    prefer_patchright = (env("BU_PATCHRIGHT_FIRST", default="true") or "true").lower() in (
        "1",
        "true",
        "yes",
    )
    if not prefer_patchright:
        return None

    candidates: list[tuple[str, Path]] = []
    for cache in _playwright_cache_dirs():
        for install_dir in cache.glob("chromium-*"):
            binary = _chrome_binary(install_dir)
            if binary:
                candidates.append((install_dir.name, binary))
    if not candidates:
        return None
    # Highest revision number wins; prefer patchright's own dirs when
    # marked (patchright reuses the plain chromium-* names).
    def _revision(name: str) -> int:
        m = re.search(r'(\d+)$', name)
        return int(m.group(1)) if m else 0
    candidates.sort(key=lambda c: _revision(c[0]), reverse=True)
    return str(candidates[0][1])


def _usage_totals(agent: Any) -> tuple[dict[str, int], str]:
    """Cumulative token totals across every LLM call so far, plus the last
    model seen. browser-use accumulates each invocation in
    TokenCost.usage_history regardless of include_cost, so this works even
    when Agent.calculate_cost is off (cost is derived at done time).
    """
    totals = {"prompt": 0, "completion": 0, "cached": 0}
    model = ""
    try:
        entries = agent.token_cost_service.usage_history
    except Exception:
        return totals, model
    for entry in entries:
        u = getattr(entry, "usage", None)
        if u is None:
            continue
        totals["prompt"] += int(getattr(u, "prompt_tokens", 0) or 0)
        totals["completion"] += int(getattr(u, "completion_tokens", 0) or 0)
        totals["cached"] += int(getattr(u, "prompt_cached_tokens", 0) or 0)
        m = str(getattr(entry, "model", "") or "")
        if m:
            model = m
    return totals, model


def attach_step_stream(agent: Any) -> None:
    """Translate the agent's bubus EventBus into NDJSON step events.

    Each step also carries a `usage` delta (tokens since the previous step)
    so the desktop client can meter live instead of waiting for `done`.
    """
    from browser_use.agent.cloud_events import CreateAgentStepEvent

    last = {"prompt": 0, "completion": 0, "cached": 0}

    def _on_step(event: Any) -> None:
        try:
            payload: dict[str, Any] = {
                "type": "step",
                "step": getattr(event, "step", 0),
                "url": getattr(event, "url", ""),
                "evaluation_previous_goal": str(
                    getattr(event, "evaluation_previous_goal", "") or ""
                )[:MAX_TEXT],
                "memory": str(getattr(event, "memory", "") or "")[:MAX_TEXT],
                "next_goal": str(getattr(event, "next_goal", "") or "")[:MAX_TEXT],
                "actions": getattr(event, "actions", []),
            }
            screenshot = getattr(event, "screenshot_url", None)
            if screenshot:
                payload["screenshot"] = screenshot

            totals, model = _usage_totals(agent)
            delta = {k: max(0, totals[k] - last[k]) for k in totals}
            if any(delta.values()):
                last.update(totals)
                payload["usage"] = {
                    "input_tokens": delta["prompt"],
                    "output_tokens": delta["completion"],
                    "cached_input_tokens": delta["cached"],
                    "model": model or (env("BU_MODEL", default="") or ""),
                }

            emit(payload)
            # Keep the saved state current so a follow-up after an
            # interrupted or killed run still remembers the last step.
            _save_resume_state(getattr(agent, "state", None), str(payload.get("url") or ""))
        except (Exception, SystemExit):
            pass  # streaming must never kill the run

    agent.eventbus.on(CreateAgentStepEvent, _on_step)


def main() -> None:
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass
    except SidecarError as exc:
        emit({"type": "error", "message": str(exc)})
    except Exception as exc:
        emit({"type": "error", "message": f"{type(exc).__name__}: {exc}"})


if __name__ == "__main__":
    main()
