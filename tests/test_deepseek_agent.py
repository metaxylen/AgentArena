"""DeepSeek R1 contestant profile, pricing, API, leaderboard and real-engine tests."""

from __future__ import annotations

import colorsys
import json
import time
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

from src.agents.models import (
    MockModel,
    ModelUnavailable,
    OpenAICompatModel,
    build_model,
    estimate_cost,
)
from src.api import create_app
from src.api.config import TestConfig
from tests.demo_helpers import read_stream

DATA = Path(__file__).resolve().parent.parent / "data"
DEEPSEEK_ID = 8
DEEPSEEK_SLUG = "deepseek-r1"
DEEPSEEK_MODEL = "deepseek/deepseek-r1-0528"


class _FakeClient:
    def __init__(self, text="FINAL ANSWER: 42"):
        self.sent = []
        self._text = text
        self.chat = NS(completions=NS(create=self.create))

    def create(self, **kwargs):
        self.sent.append(kwargs)
        msg = NS(content=self._text, tool_calls=None)
        return NS(choices=[NS(message=msg)], usage=NS(prompt_tokens=100, completion_tokens=40))


def _deepseek_profile() -> dict:
    agents = json.loads((DATA / "agents.json").read_text(encoding="utf-8"))
    matches = [a for a in agents if a["slug"] == DEEPSEEK_SLUG]
    assert len(matches) == 1
    return matches[0]


def test_deepseek_catalog_profile_and_palette_rule():
    profile = _deepseek_profile()
    assert profile["id"] == DEEPSEEK_ID
    assert profile["display_name"] == "DeepSeek R1"
    assert profile["provider"] == "openrouter"
    assert profile["model"] == DEEPSEEK_MODEL
    assert profile["enabled"] is True
    assert profile["judge"] is False
    assert set(profile["tools"]) == {"python_exec", "calculator", "file_read"}
    assert profile["temperature"] == 0.2

    # Palette rule (T-509): no green or teal (hue 90-190 degrees) anywhere in agent colors.
    hex_color = profile["color"].lstrip("#")
    r, g, b = (int(hex_color[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    hue_deg = colorsys.rgb_to_hsv(r, g, b)[0] * 360.0
    assert not (90.0 <= hue_deg <= 190.0), f"color {profile['color']} is in banned green/teal range"


@pytest.mark.parametrize(
    ("in_tokens", "out_tokens", "expected"),
    [
        (1_000_000, 0, 0.50),
        (0, 1_000_000, 2.15),
        (1_000, 1_000, 0.00265),
        (0, 0, 0.0),
    ],
)
def test_deepseek_estimated_cost(in_tokens, out_tokens, expected):
    assert estimate_cost(DEEPSEEK_MODEL, in_tokens, out_tokens) == expected


def test_deepseek_model_factory_mock_and_live():
    profile = _deepseek_profile()

    mocked = build_model(profile, {"AGENTARENA_MODE": "mock"})
    assert isinstance(mocked, MockModel) and mocked.style == "solver"

    with pytest.raises(ModelUnavailable, match="OPENROUTER_API_KEY"):
        build_model(profile, {"AGENTARENA_MODE": "live", "OPENROUTER_API_KEY": ""})

    fake = _FakeClient("FINAL ANSWER: 144")
    live = build_model(
        profile,
        {"AGENTARENA_MODE": "live", "OPENROUTER_API_KEY": "test-key"},
        client=fake,
    )
    assert isinstance(live, OpenAICompatModel)
    assert live.name == f"openrouter:{DEEPSEEK_MODEL}"
    resp = live.complete([{"role": "user", "content": "12 * 12"}], [])
    assert resp.text == "FINAL ANSWER: 144"
    assert (resp.input_tokens, resp.output_tokens) == (100, 40)
    assert fake.sent[0]["model"] == DEEPSEEK_MODEL


@pytest.mark.parametrize("category", ["math", "code", "file_qa", "reasoning", "arena_hard"])
def test_deepseek_races_streams_and_receives_blind_vote_in_every_category(client, category):
    tasks = client.get(f"/api/tasks?category={category}").get_json()["tasks"]
    assert tasks
    task_id = tasks[0]["id"]

    created = client.post(
        "/api/battles",
        json={"task_id": task_id, "agent_ids": [DEEPSEEK_ID, 1, 5]},
    )
    assert created.status_code == 201
    battle_id = created.get_json()["battle_id"]

    # Blind before vote.
    before = client.get(f"/api/battles/{battle_id}").get_json()
    assert all(p["display_name"] is None for p in before["participants"])

    events = read_stream(client, battle_id)
    assert events[-1]["type"] == "battle_finished"
    assert any(e["type"] == "judge_result" for e in events)

    after_stream = client.get(f"/api/battles/{battle_id}").get_json()
    assert after_stream["battle"]["status"] == "finished"

    # Vote for lane A and confirm DeepSeek R1 is revealed with Elo movement.
    lane_a_id = after_stream["participants"][0]["id"]
    voted = client.post(
        f"/api/battles/{battle_id}/vote",
        json={"participant_id": lane_a_id},
    )
    assert voted.status_code == 201
    reveal = voted.get_json()["reveal"]
    names = {item["display_name"] for item in reveal}
    assert "DeepSeek R1" in names
    assert all("elo_change" in item for item in reveal)


def test_deepseek_side_by_side_battle_shows_name_and_blocks_vote(client):
    created = client.post(
        "/api/battles",
        json={"task_id": 1, "agent_ids": [DEEPSEEK_ID, 1], "mode": "side"},
    )
    assert created.status_code == 201
    battle_id = created.get_json()["battle_id"]
    state = client.get(f"/api/battles/{battle_id}").get_json()
    assert {p["display_name"] for p in state["participants"]} == {"DeepSeek R1", "Gemini Flash"}

    read_stream(client, battle_id)
    vote = client.post(
        f"/api/battles/{battle_id}/vote",
        json={"participant_id": state["participants"][0]["id"]},
    )
    assert vote.status_code == 409


def test_deepseek_appears_on_leaderboard_agent_card_and_seeded_history():
    class SeededConfig(TestConfig):
        DEMO_HISTORY = True

    seeded = create_app(SeededConfig).test_client()

    for board in ("all", "math", "code", "file_qa", "reasoning"):
        rows = seeded.get(f"/api/leaderboard?category={board}").get_json()["rows"]
        ds_rows = [r for r in rows if r["slug"] == DEEPSEEK_SLUG]
        assert len(ds_rows) == 1, f"DeepSeek R1 missing from {board} leaderboard"
        assert ds_rows[0]["elo"] > 1500
        assert ds_rows[0]["elo_ci_low"] <= ds_rows[0]["elo"] <= ds_rows[0]["elo_ci_high"]

    card = seeded.get(f"/api/agents/{DEEPSEEK_ID}")
    assert card.status_code == 200
    payload = card.get_json()
    assert payload["agent"]["display_name"] == "DeepSeek R1"
    assert payload["agent"]["provider"] == "openrouter"
    assert payload["overall"]["slug"] == DEEPSEEK_SLUG
    assert len(payload["categories"]) == 4
    assert payload["opponents"], "DeepSeek R1 should have head-to-head opponents from seeded votes"

    page = seeded.get(f"/agents/{DEEPSEEK_ID}")
    assert page.status_code == 200

    history = seeded.get("/api/leaderboard/history").get_json()["agents"]
    ds_hist = next(a for a in history if a["slug"] == DEEPSEEK_SLUG)
    assert any(not point["seed"] for point in ds_hist["points"])

    matrix = seeded.get("/api/leaderboard/matrix").get_json()
    assert any(a["slug"] == DEEPSEEK_SLUG for a in matrix["agents"])


def test_deepseek_runs_end_to_end_in_real_engine_mock_mode(tmp_path):
    app = create_app(
        {
            **{k: getattr(TestConfig, k) for k in dir(TestConfig) if k.isupper()},
            "ENGINE": "real",
            "BATTLES_FILE": str(tmp_path / "battles.json"),
        }
    )
    real_client = app.test_client()

    created = real_client.post(
        "/api/battles",
        json={"task_id": 2, "agent_ids": [DEEPSEEK_ID, 5]},
    )
    assert created.status_code == 201
    battle_id = created.get_json()["battle_id"]

    deadline = time.monotonic() + 10
    state = None
    while time.monotonic() < deadline:
        state = real_client.get(f"/api/battles/{battle_id}").get_json()
        if state["battle"]["status"] == "finished":
            break
        time.sleep(0.1)

    assert state is not None and state["battle"]["status"] == "finished"
    answers = [p["final_answer"] for p in state["participants"]]
    assert "277144" in answers  # DeepSeek profile runs the real python tool in mock mode
    assert state["battle"]["winner_label"] is not None
