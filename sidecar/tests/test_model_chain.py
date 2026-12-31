"""Tests for the client-side model combo (no browser-use import needed)."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest

from bu_sidecar import DEFAULT_MODEL_CHAIN, FallbackChatModel, _model_chain


class FakeResult:
    def __init__(self, completion: str) -> None:
        self.completion = completion


class FakeClient:
    def __init__(
        self, model: str, *, fail: Exception | None = None, completion: str = "ok"
    ) -> None:
        self.model = model
        self.base_url = "http://example.test/v1"
        self.fail = fail
        self.completion = completion
        self.calls = 0

    async def ainvoke(
        self, messages: Any, output_format: Any = None, **kwargs: Any
    ) -> FakeResult:
        self.calls += 1
        if self.fail is not None:
            raise self.fail
        return FakeResult(self.completion)


def test_default_combo_alias_expands_to_chain(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("BU_MODEL_FALLBACKS", raising=False)
    assert DEFAULT_MODEL_CHAIN[0] == "combo/auto-general"
    assert _model_chain("combo/auto-general") == list(DEFAULT_MODEL_CHAIN)
    assert _model_chain("mypilot/auto") == list(DEFAULT_MODEL_CHAIN)
    assert _model_chain("freeauto") == list(DEFAULT_MODEL_CHAIN)


def test_concrete_model_with_env_fallbacks_dedupes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BU_MODEL_FALLBACKS", "ovh/y, ovh/x, ovh/z")
    assert _model_chain("ovh/x") == ["ovh/x", "ovh/y", "ovh/z"]


def test_fallback_skips_errors_and_empty_completions() -> None:
    clients = [
        FakeClient("a", fail=RuntimeError("down")),
        FakeClient("b", completion=""),
        FakeClient("c", completion="ok"),
    ]
    combo = FallbackChatModel(clients, "mypilot/auto")
    result = asyncio.run(combo.ainvoke([]))
    assert result.completion == "ok"
    assert [c.calls for c in clients] == [1, 1, 1]


def test_fallback_remembers_last_working_model() -> None:
    first = FakeClient("a", fail=RuntimeError("down"))
    second = FakeClient("b", completion="ok")
    combo = FallbackChatModel([first, second], "mypilot/auto")
    assert asyncio.run(combo.ainvoke([])).completion == "ok"
    assert asyncio.run(combo.ainvoke([])).completion == "ok"
    assert first.calls == 1
    assert second.calls == 2


def test_fallback_raises_last_error_when_all_fail() -> None:
    clients = [
        FakeClient("a", fail=RuntimeError("a down")),
        FakeClient("b", fail=ValueError("b down")),
    ]
    combo = FallbackChatModel(clients, "mypilot/auto")
    with pytest.raises(ValueError):
        asyncio.run(combo.ainvoke([]))


def test_lazy_clients_are_built_only_when_tried(monkeypatch: pytest.MonkeyPatch) -> None:
    import bu_sidecar

    built: list[str] = []

    class Built:
        def __init__(self, model: str) -> None:
            self.model = model
            self.base_url = "http://example.test/v1"
            self.calls = 0

        async def ainvoke(
            self, messages: Any, output_format: Any = None, **kwargs: Any
        ) -> FakeResult:
            self.calls += 1
            return FakeResult("ok")

    def fake_build(model: str, token: str, base_url: str) -> Any:
        built.append(model)
        return Built(model)

    monkeypatch.setattr(bu_sidecar, "_build_model_client", fake_build)
    monkeypatch.setenv("BU_MODEL", "combo/auto-general")
    monkeypatch.setenv("BU_LLM_API_KEY", "test-key")
    monkeypatch.delenv("BU_LLM_BASE_URL", raising=False)
    monkeypatch.delenv("BU_ROUTER_URL", raising=False)

    llm = bu_sidecar.build_llm()
    assert built == []
    result = asyncio.run(llm.ainvoke([]))
    assert result.completion == "ok"
    assert built == ["combo/auto-general"]


def test_failed_model_is_cooled_down_and_attempts_are_capped() -> None:
    now = [0.0]
    clients = [
        FakeClient("a", fail=RuntimeError("down")),
        FakeClient("b", fail=RuntimeError("down")),
        FakeClient("c", fail=RuntimeError("down")),
        FakeClient("d", completion="ok"),
    ]
    combo = FallbackChatModel(
        clients,
        "mypilot/auto",
        max_attempts=2,
        cooldown_s=60,
        clock=lambda: now[0],
    )
    with pytest.raises(RuntimeError):
        asyncio.run(combo.ainvoke([]))
    assert [c.calls for c in clients] == [1, 1, 0, 0]

    # Second call skips the two models cooling down and succeeds on the next one.
    result = asyncio.run(combo.ainvoke([]))
    assert result.completion == "ok"
    assert [c.calls for c in clients] == [1, 1, 1, 1]

    # After the cooldown expires the failed models are eligible again.
    now[0] = 61.0
    combo2 = FallbackChatModel(
        clients, "mypilot/auto", max_attempts=2, cooldown_s=60, clock=lambda: now[0]
    )
    with pytest.raises(RuntimeError):
        asyncio.run(combo2.ainvoke([]))
    assert clients[3].calls == 1


def test_single_concrete_model_stays_lazy_and_exposes_identity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import bu_sidecar

    built: list[str] = []

    class Built:
        def __init__(self, model: str) -> None:
            self.model = model

        async def ainvoke(
            self, messages: Any, output_format: Any = None, **kwargs: Any
        ) -> FakeResult:
            return FakeResult("ok")

    def fake_build(model: str, token: str, base_url: str) -> Any:
        built.append(model)
        return Built(model)

    monkeypatch.setattr(bu_sidecar, "_build_model_client", fake_build)
    monkeypatch.setenv("BU_MODEL", "ovh/x")
    monkeypatch.delenv("BU_MODEL_FALLBACKS", raising=False)
    monkeypatch.setenv("BU_LLM_API_KEY", "test-key")
    monkeypatch.delenv("BU_LLM_BASE_URL", raising=False)
    monkeypatch.delenv("BU_ROUTER_URL", raising=False)

    llm = bu_sidecar.build_llm()
    assert built == []
    assert llm.model == "ovh/x"
    assert llm.name == "ovh/x"
    assert llm.provider == "openai"
    assert asyncio.run(llm.ainvoke([])).completion == "ok"
    assert built == ["ovh/x"]
