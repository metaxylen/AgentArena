"""Contestant catalog for the stretch engine (T-108): data/agents.json."""

import json
from pathlib import Path

from src.api.demo_store import DemoStore

DATA = Path(__file__).resolve().parents[1] / "data"
REAL_PROVIDERS = {"gemini", "groq", "openrouter", "ollama"}


def agents():
    return json.loads((DATA / "agents.json").read_text(encoding="utf-8"))


def test_three_offline_mock_profiles():
    mocks = {a["slug"] for a in agents() if a["provider"] == "mock"}
    assert mocks == {"mock-solver", "mock-guesser", "mock-slow"}


def test_one_profile_per_real_provider_with_the_shared_prompt():
    profiles = agents()
    assert REAL_PROVIDERS <= {a["provider"] for a in profiles}
    for agent in profiles:
        assert agent["temperature"] == 0.2
        assert agent["system_prompt"].endswith("End with `FINAL ANSWER: <answer>`.")


def test_exactly_one_judge_and_it_is_a_real_enabled_model():
    judges = [a for a in agents() if a["judge"]]
    assert [j["slug"] for j in judges] == ["gemini-flash"]
    assert judges[0]["provider"] in REAL_PROVIDERS and judges[0]["enabled"]
    assert "JUDGE_AGENT_SLUG=gemini-flash" in (DATA.parent / ".env.example").read_text()


def test_the_demo_store_still_loads_the_catalog():
    store = DemoStore(DATA, 0)
    assert len([a for a in store.agents() if not a.get("recorded")]) == len(agents())
    assert "system_prompt" not in store.agents()[0]  # the API shape did not change
