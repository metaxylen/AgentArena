"""Visitor sessions (T-208): one blind vote per visitor, and a battle rate limit per visitor.

Two test clients of one app are two visitors: each keeps its own session cookie.
"""

import json

from src.api import create_app
from src.api.config import TestConfig
from tests.demo_helpers import make_battle, read_stream


def two_visitors(config=TestConfig):
    app = create_app(config)
    return app, app.test_client(), app.test_client()


def state(client, battle_id):
    return client.get(f"/api/battles/{battle_id}").get_json()


def vote(client, battle_id, participant_id=None):
    return client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": participant_id})


def finished_battle(client, agent_ids=(1, 2, 3)):
    battle_id = make_battle(client, agent_ids=agent_ids)
    read_stream(client, battle_id)
    return battle_id


def rows(client):
    return {r["agent_id"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}


def test_a_vote_reveals_names_only_to_the_visitor_who_cast_it():
    _app, a, b = two_visitors()
    battle_id = finished_battle(a)
    pick = state(a, battle_id)["participants"][0]["id"]

    assert vote(a, battle_id, pick).status_code == 201
    assert state(a, battle_id)["battle"]["voted"] is True
    assert all(p["display_name"] for p in state(a, battle_id)["participants"])

    seen_by_b = state(b, battle_id)
    assert seen_by_b["battle"]["voted"] is False
    assert all(p["display_name"] is None for p in seen_by_b["participants"])
    assert all(p["model"] is None and p["provider"] is None for p in seen_by_b["participants"])


def test_a_second_visitor_can_vote_and_each_vote_counts_once():
    _app, a, b = two_visitors()
    battle_id = finished_battle(a, agent_ids=(1, 2))
    before = rows(a)

    assert vote(a, battle_id).status_code == 201
    assert vote(b, battle_id).status_code == 201
    after = rows(a)
    for agent_id in (1, 2):
        assert after[agent_id]["battles"] == before[agent_id]["battles"] + 2
        assert after[agent_id]["ties"] == before[agent_id]["ties"] + 2
    assert a.get("/api/stats").get_json()["stats"]["votes"] == 2


def test_the_same_visitor_cannot_vote_twice():
    _app, a, b = two_visitors()
    battle_id = finished_battle(a)
    assert vote(a, battle_id).status_code == 201
    second = vote(a, battle_id)
    assert second.status_code == 409
    assert second.get_json()["error"]["code"] == "conflict"
    assert vote(b, battle_id).status_code == 201  # the other visitor is not blocked


def test_the_eleventh_battle_in_an_hour_is_rate_limited():
    app, a, b = two_visitors()
    limit = app.config["BATTLES_PER_SESSION_PER_HOUR"]
    assert limit == 10
    for _ in range(limit):
        make_battle(a)

    resp = a.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 2]})
    assert resp.status_code == 429
    assert resp.get_json()["error"]["code"] == "rate_limited"
    assert resp.get_json()["error"]["message"]
    assert 1 <= int(resp.headers["Retry-After"]) <= 3600
    assert make_battle(b)  # the limit is per visitor


def test_the_rate_window_slides_after_an_hour():
    app, a, _b = two_visitors()
    store = app.config["STORE"]
    now = [1000.0]
    store._clock = lambda: now[0]
    for _ in range(10):
        make_battle(a)
    assert a.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 2]}).status_code == 429

    now[0] += 3600  # the first battles leave the one-hour window
    assert make_battle(a)


def test_rejected_requests_do_not_use_up_the_limit():
    _app, a, _b = two_visitors()
    for _ in range(12):
        resp = a.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 1]})
        assert resp.status_code == 400
    assert make_battle(a)


def test_the_saved_file_round_trips_two_visitors_votes(tmp_path):
    battles_file = tmp_path / "battles.json"
    config = type("SavingConfig", (TestConfig,), {"BATTLES_FILE": str(battles_file)})
    _app, a, b = two_visitors(config)
    battle_id = finished_battle(a, agent_ids=(1, 2))
    pick = state(a, battle_id)["participants"][1]["id"]
    assert vote(a, battle_id, pick).status_code == 201
    assert vote(b, battle_id).status_code == 201
    expected = rows(a)

    saved = json.loads(battles_file.read_text(encoding="utf-8"))["battles"]
    [entry] = [e for e in saved if e["id"] == battle_id]  # the file also holds warm-start battles
    assert len(entry["votes"]) == 2
    assert len({v["visitor"] for v in entry["votes"]}) == 2

    restarted = create_app(config)
    a_again = restarted.test_client()
    a_again.set_cookie("session", a.get_cookie("session").value)  # same browser
    stranger = restarted.test_client()
    assert rows(stranger) == expected  # both votes replayed once each
    assert state(a_again, battle_id)["battle"]["voted"] is True
    assert vote(a_again, battle_id).status_code == 409
    assert state(stranger, battle_id)["battle"]["voted"] is False
    assert vote(stranger, battle_id).status_code == 201
