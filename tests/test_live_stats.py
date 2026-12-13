"""Real-engine battles feed the stats pages too (R-05): a judged live run gets an `outcome`."""

import time

import pytest

from src.api import create_app
from src.api.config import TestConfig
from src.api.live_battles import live_outcome


@pytest.mark.parametrize(
    ("participant", "expected"),
    [
        ({"status": "error", "score": {"check_passed": True}}, "error"),
        ({"status": "done", "score": {"check_passed": True}}, "right"),
        ({"status": "done", "score": {"check_passed": False}}, "wrong"),
        ({"status": "done", "score": {"check_passed": None, "judge_score": 8}}, "right"),
        ({"status": "done", "score": {"check_passed": None, "judge_score": 3}}, "wrong"),
        ({"status": "done", "score": None}, "wrong"),
    ],
)
def test_live_outcome(participant, expected):
    assert live_outcome(participant) == expected


class RealConfig(TestConfig):
    ENGINE = "real"
    AGENTARENA_MODE = "mock"


def test_a_finished_real_battle_does_not_break_the_stats_routes():
    client = create_app(RealConfig).test_client()
    agents = [a["id"] for a in client.get("/api/agents").get_json()["agents"] if a["enabled"]]
    battle_id = client.post(
        "/api/battles", json={"task_id": 1, "agent_ids": agents[:2]}
    ).get_json()["battle_id"]
    deadline = time.monotonic() + 30
    while client.get(f"/api/battles/{battle_id}").get_json()["battle"]["status"] != "finished":
        assert time.monotonic() < deadline
        time.sleep(0.1)
    battle = client.get(f"/api/battles/{battle_id}").get_json()["battle"]
    assert battle["mode"] == "blind"
    for url in ("/api/leaderboard", "/api/leaderboard/history", "/api/battles/history", "/history"):
        assert client.get(url).status_code == 200, url
