"""Visitor sessions (T-208): one blind vote per visitor, and a battle rate limit per visitor.

Two test clients of one app are two visitors: each keeps its own session cookie.
"""

import json

import pytest

from src.api import create_app, demo_store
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


TenAnHour = type("TenAnHour", (TestConfig,), {"BATTLES_PER_SESSION_PER_HOUR": 10})


def test_the_eleventh_battle_in_an_hour_is_rate_limited():
    app, a, b = two_visitors(TenAnHour)
    limit = app.config["BATTLES_PER_SESSION_PER_HOUR"]
    for _ in range(limit):
        make_battle(a)

    resp = a.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 2]})
    assert resp.status_code == 429
    assert resp.get_json()["error"]["code"] == "rate_limited"
    assert resp.get_json()["error"]["message"]
    assert 1 <= int(resp.headers["Retry-After"]) <= 3600
    assert make_battle(b)  # the limit is per visitor


@pytest.mark.parametrize(
    "seconds, text",
    [
        (1, "in 1 second"),
        (30, "in 30 seconds"),
        (59, "in 59 seconds"),
        (60, "in 1 minute"),
        (61, "in 2 minutes"),
        (2859, "in 48 minutes"),
        (3600, "in 60 minutes"),
    ],
)
def test_the_wait_is_said_in_plain_units(seconds, text):
    assert demo_store.human_wait(seconds) == text


def test_the_rate_limit_message_is_human_and_keeps_the_seconds():
    app, a, _b = two_visitors(TenAnHour)
    now = [1000.0]
    app.config["STORE"]._clock = lambda: now[0]
    for _ in range(10):
        make_battle(a)
    now[0] += 3600 - 2859  # the first battle leaves the window 2859 s from now
    resp = a.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 2]})
    assert resp.status_code == 429
    message = resp.get_json()["error"]["message"]
    assert message == "At most 10 battles per hour, try again in 48 minutes"
    assert " s" not in message
    assert resp.headers["Retry-After"] == "2859"


def test_the_rate_window_slides_after_an_hour():
    app, a, _b = two_visitors(TenAnHour)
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


# ---------- the latest list on the home page (review of #108) ----------


def latest_entry(client, battle_id):
    entries = [
        e for e in client.get("/api/battles").get_json()["battles"] if e["id"] == f"b-{battle_id}"
    ]
    assert len(entries) == 1  # one entry per battle, however many visitors voted
    return entries[0]


def test_the_latest_list_stays_blind_until_this_visitor_votes():
    _app, a, b = two_visitors()
    battle_id = finished_battle(a)
    pick = state(a, battle_id)["participants"][0]
    assert vote(a, battle_id, pick["id"]).status_code == 201
    names = [p["display_name"] for p in state(a, battle_id)["participants"]]
    judged = state(a, battle_id)["battle"]["winner_label"]
    judges_pick = names[[*"ABCD"].index(judged)] if judged else "Tie"

    seen_by_a = latest_entry(a, battle_id)
    assert seen_by_a["hidden"] is False
    assert seen_by_a["agents"] == names
    assert seen_by_a["winner"] == judges_pick
    assert seen_by_a["your_pick"] == names[0]

    seen_by_b = latest_entry(b, battle_id)
    assert seen_by_b["hidden"] is True
    assert seen_by_b["agents"] is None and seen_by_b["winner"] is None
    assert seen_by_b["your_pick"] is None
    assert seen_by_b["task_title"] and seen_by_b["time_ago"]  # the rest still shows

    assert vote(b, battle_id).status_code == 201  # b votes a tie
    seen_by_b = latest_entry(b, battle_id)
    assert seen_by_b["hidden"] is False
    assert seen_by_b["agents"] == names
    assert seen_by_b["your_pick"] == "Tie"  # each visitor sees their own pick
    assert latest_entry(a, battle_id)["your_pick"] == names[0]
    assert seen_by_b["winner"] == judges_pick  # and nobody's vote changes the judge's


def test_a_battle_voted_by_two_visitors_is_listed_once():
    _app, a, b = two_visitors()
    first = finished_battle(a, agent_ids=(1, 2))
    second = finished_battle(a, agent_ids=(2, 3))
    assert vote(a, first).status_code == 201
    assert vote(a, second).status_code == 201
    assert vote(b, first).status_code == 201  # the newest vote moves its battle to the top

    ids = [e["id"] for e in a.get("/api/battles").get_json()["battles"]]
    assert len(ids) == len(set(ids))
    assert ids[:2] == [f"b-{first}", f"b-{second}"]


def test_the_latest_list_starts_empty_without_a_seed_list():
    """T-604-B: every entry is a real battle, so a store with no battles lists none."""
    _app, a, _b = two_visitors()
    assert a.get("/api/battles").get_json()["battles"] == []


def test_a_team_can_rehearse_without_using_up_the_live_demo():
    app, a, _b = two_visitors()
    for _ in range(40):
        make_battle(a)


def test_a_limit_of_zero_or_less_means_no_limit():
    for limit in (0, -1):
        config = type("NoLimitConfig", (TestConfig,), {"BATTLES_PER_SESSION_PER_HOUR": limit})
        _app, a, _b = two_visitors(config)
        for _ in range(12):
            assert make_battle(a)


def test_answers_and_scores_stay_hidden_until_the_verdict():
    """T-307: a pending battle shows no final answer and no score; the stream's verdict does."""
    _app, a, b = two_visitors()
    battle_id = make_battle(a, agent_ids=(1, 2))

    pending = state(b, battle_id)
    assert pending["battle"]["status"] == "pending"
    assert all(p["final_answer"] is None and p["score"] is None for p in pending["participants"])

    read_stream(a, battle_id)
    finished = state(b, battle_id)
    assert finished["battle"]["status"] == "finished"
    assert all(p["score"] is not None for p in finished["participants"])
    # an answer exactly on the lanes that finished; a random battle may have none (T-418)
    for p in finished["participants"]:
        assert (p["final_answer"] is not None) == (p["status"] == "done")
