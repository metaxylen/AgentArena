"""GET /api/stats (T-311): every number against the seed files, and battles / votes counting up."""

import json

from src.api import ROOT
from tests.demo_helpers import make_battle, read_stream

DATA = ROOT / "data"
KEYS = ("tasks", "categories", "agents", "enabled_agents", "tools", "battles", "votes")


def _seed(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def _stats(client):
    resp = client.get("/api/stats")
    assert resp.status_code == 200
    return resp.get_json()["stats"]


def test_stats_match_the_seed_files(client):
    tasks = _seed("tasks.json")
    agents = _seed("agents.json") + _seed("recorded_agents.json")
    stats = _stats(client)
    assert set(stats) == set(KEYS)
    assert stats["tasks"] == len(tasks)
    assert stats["categories"] == len({t["category"] for t in tasks})
    assert stats["agents"] == len(agents)
    assert stats["enabled_agents"] == sum(1 for a in agents if a["enabled"])
    assert stats["tools"] == len({tool for a in agents for tool in a["tools"]})
    assert stats["battles"] == 0 and stats["votes"] == 0  # TestConfig saves nothing, loads nothing


def test_creating_a_battle_and_voting_raise_the_counts_by_one(client):
    before = _stats(client)
    battle_id = make_battle(client)
    after_battle = _stats(client)
    assert after_battle["battles"] == before["battles"] + 1
    assert after_battle["votes"] == before["votes"]

    read_stream(client, battle_id)  # the battle finishes, so the vote is allowed
    resp = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    assert resp.status_code == 201
    after_vote = _stats(client)
    assert after_vote["battles"] == before["battles"] + 1
    assert after_vote["votes"] == before["votes"] + 1


def test_saved_battles_and_votes_count_after_a_restart(tmp_path):
    from src.api import create_app
    from src.api.config import TestConfig

    config = type("SavingConfig", (TestConfig,), {"BATTLES_FILE": str(tmp_path / "battles.json")})
    first = create_app(config).test_client()
    before = _stats(first)  # includes the warm-start battles of data/demo_battles.json (T-212)
    for _ in range(2):
        battle_id = make_battle(first)
    read_stream(first, battle_id)
    vote = first.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    assert vote.status_code == 201

    restarted = create_app(config).test_client()
    stats = _stats(restarted)
    assert (stats["battles"], stats["votes"]) == (before["battles"] + 2, before["votes"] + 1)
