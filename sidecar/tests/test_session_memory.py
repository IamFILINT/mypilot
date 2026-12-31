"""Tests for per-session state, resume gating, and file delivery."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

import bu_sidecar


class FakeResult:
    def __init__(self, attachments: list[str]) -> None:
        self.attachments = attachments


class FakeHistory:
    def __init__(self, results: list[FakeResult], actions: list[dict[str, Any]]) -> None:
        self._results = results
        self._actions = actions

    def action_results(self) -> list[FakeResult]:
        return self._results

    def model_actions(self) -> list[dict[str, Any]]:
        return self._actions


def test_output_dir_uses_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("BU_OUTPUT_DIR", str(tmp_path / "out"))
    assert bu_sidecar.output_dir() == tmp_path / "out"


def test_deliver_files_copies_external_files(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    out_dir = tmp_path / "outputs"
    out_dir.mkdir()
    outside = tmp_path / "song.mp3"
    outside.write_bytes(b"audio")
    inside = out_dir / "report.md"
    inside.write_text("ok", encoding="utf-8")
    history = FakeHistory(
        results=[FakeResult([str(outside), str(inside)])],
        actions=[{"done": {"files_to_display": [str(outside)]}}],
    )
    delivered = bu_sidecar._deliver_files(history, out_dir)
    names = sorted(p.name for p in delivered)
    assert names == ["report.md", "song.mp3"]
    assert (out_dir / "song.mp3").read_bytes() == b"audio"
    assert len(delivered) == 2


def test_deliver_files_renames_name_collision(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    out_dir = tmp_path / "outputs"
    out_dir.mkdir()
    (out_dir / "song.mp3").write_bytes(b"old")
    outside = tmp_path / "other" / "song.mp3"
    outside.parent.mkdir()
    outside.write_bytes(b"new audio")
    history = FakeHistory(results=[FakeResult([str(outside)])], actions=[])
    delivered = bu_sidecar._deliver_files(history, out_dir)
    assert delivered == [out_dir.resolve() / "song (2).mp3"]
    assert (out_dir / "song (2).mp3").read_bytes() == b"new audio"


def test_save_resume_state_writes_payload(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("BU_SESSION_ID", "sess-1")
    monkeypatch.setenv("BU_SESSION_DIR", str(tmp_path / "run"))

    class FakeState:
        def model_dump(self, *, mode: str) -> dict[str, Any]:
            assert mode == "json"
            return {"n_steps": 4}

    bu_sidecar._save_resume_state(FakeState(), "https://example.com")
    payload = json.loads((tmp_path / "run" / "agent_state.json").read_text("utf-8"))
    assert payload["session_id"] == "sess-1"
    assert payload["last_url"] == "https://example.com"
    assert payload["agent_state"] == {"n_steps": 4}


def test_output_snapshot_detects_new_files(tmp_path: Path) -> None:
    out_dir = tmp_path / "outputs"
    out_dir.mkdir()
    (out_dir / "old.txt").write_text("a", encoding="utf-8")
    before = bu_sidecar._output_snapshot(out_dir)
    (out_dir / "new.pdf").write_bytes(b"pdf")
    after = bu_sidecar._output_snapshot(out_dir)
    changed = [name for name, meta in after.items() if before.get(name) != meta]
    assert changed == ["new.pdf"]


def test_copy_to_downloads_dir_copies_and_renames(tmp_path: Path) -> None:
    src_dir = tmp_path / "outputs"
    src_dir.mkdir()
    src = src_dir / "song.mp3"
    src.write_bytes(b"audio")
    dest_dir = tmp_path / "Downloads"
    dest_dir.mkdir()
    (dest_dir / "song.mp3").write_bytes(b"old")
    copied = bu_sidecar._copy_to_downloads_dir([str(src), str(src)], dest_dir)
    assert copied == [dest_dir.resolve() / "song (1).mp3"]
    assert (dest_dir / "song (1).mp3").read_bytes() == b"audio"


def test_load_resume_state_skips_without_resume_flag(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("BU_SESSION_DIR", str(tmp_path / "run"))
    monkeypatch.delenv("BU_RESUME_SESSION_ID", raising=False)
    (tmp_path / "run").mkdir()
    (tmp_path / "run" / "agent_state.json").write_text("{}", encoding="utf-8")
    assert bu_sidecar._load_resume_state() == (None, "")
