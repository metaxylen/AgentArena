"""Checks data/demo_battles.json, the warm-start battles a fresh checkout loads (T-212).

The shape is the one T-211 reads: `{"task_slug", "agent_slugs", "vote_slug"?}`, where a
null `vote_slug` is a tie and a missing one means the battle was not voted on.
"""

import json
from pathlib import Path

import pytest

DATA = Path(__file__).resolve().parent.parent / "data"
CORE = ("math", "code", "file_qa", "reasoning")


def load(name):
    with open(DATA / name, encoding="utf-8") as handle:
        return json.load(handle)


@pytest.fixture(scope="module")
def battles():
    return load("demo_battles.json")


@pytest.fixture(scope="module")
def tasks():
    return {t["slug"]: t for t in load("tasks.json")}


@pytest.fixture(scope="module")
def agents():
    return {a["slug"]: a for a in load("agents.json")}


def test_every_slug_exists(battles, tasks, agents):
    for n, entry in enumerate(battles, start=1):
        assert entry["task_slug"] in tasks, f"battle {n}: unknown task {entry['task_slug']!r}"
        for slug in entry["agent_slugs"]:
            assert slug in agents, f"battle {n}: unknown agent {slug!r}"
            assert agents[slug]["enabled"], f"battle {n}: {slug} is disabled"


def test_two_to_four_different_agents(battles):
    for n, entry in enumerate(battles, start=1):
        slugs = entry["agent_slugs"]
        assert 2 <= len(slugs) <= 4, f"battle {n}: {len(slugs)} agents"
        assert len(set(slugs)) == len(slugs), f"battle {n}: an agent appears twice"


def test_vote_is_one_of_the_battle_agents(battles):
    for n, entry in enumerate(battles, start=1):
        keys = {"task_slug", "agent_slugs", "vote_slug", "showcase"}
        assert set(entry) <= keys, f"battle {n}: extra key"
        vote = entry.get("vote_slug")
        assert vote is None or vote in entry["agent_slugs"], f"battle {n}: vote for {vote!r}"


def test_the_mix_the_plan_asks_for(battles, tasks):
    assert len(battles) == 13
    for category in CORE:
        count = sum(tasks[e["task_slug"]]["category"] == category for e in battles)
        assert count >= 2, f"only {count} {category} battles"
    assert any("vote_slug" in e and e["vote_slug"] is None for e in battles), "no tie"
    assert any("vote_slug" not in e for e in battles), "no battle without a vote"
    assert {len(e["agent_slugs"]) for e in battles} == {2, 3, 4}
    guesser_loses = [
        e
        for e in battles
        if "mock-guesser" in e["agent_slugs"] and e.get("vote_slug") not in (None, "mock-guesser")
    ]
    assert guesser_loses, "mock-guesser never loses a vote"


def test_the_last_battle_fills_the_home_replay(tmp_path):
    """Four named agents, a public result and no vote, so the home page can replay four lanes
    after a reset without moving any rating."""
    from src.api import create_app
    from src.api.config import TestConfig

    class WarmConfig(TestConfig):
        BATTLES_FILE = str(tmp_path / "battles.json")

    client = create_app(WarmConfig).test_client()
    newest = client.get("/api/battles/history?status=finished").get_json()["battles"][0]
    assert (newest["id"], newest["mode"], newest["voted"]) == (13, "side", False)
    names = {p["display_name"] for p in newest["participants"]}
    assert names == {"Gemini Flash", "Llama 3.3 70B", "Qwen Coder", "DeepSeek R1"}
    scores = [p["final_score"] for p in newest["participants"]]
    assert scores.count(0) == 1, "one wrong answer scores nothing"
    assert client.post("/api/battles/13/vote", json={"participant_id": None}).status_code == 409


def test_a_fresh_start_loads_every_battle(tmp_path):
    """No saved file yet: the app warm-starts from the demo file (T-211 step 3)."""
    from src.api import create_app
    from src.api.config import TestConfig

    class WarmConfig(TestConfig):
        BATTLES_FILE = str(tmp_path / "battles.json")

    client = create_app(WarmConfig).test_client()
    battles = load("demo_battles.json")
    for battle_id in range(1, len(battles) + 1):
        assert client.get(f"/api/battles/{battle_id}").status_code == 200
    assert client.get(f"/api/battles/{len(battles) + 1}").status_code == 404
    voted = {e["task_slug"] for e in battles if "vote_slug" in e}
    latest = client.get("/api/battles").get_json()["battles"]
    shown = {b["task_title"] for b in latest}
    titles = {t["slug"]: t["title"] for t in load("tasks.json")}
    assert {titles[slug] for slug in voted} <= shown
