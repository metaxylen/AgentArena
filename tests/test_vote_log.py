"""The store's vote log behind GET /api/votes.csv (S-12): blind names stay blind."""

from src.api import create_app
from src.api.config import TestConfig
from tests.demo_helpers import read_stream


class SeededConfig(TestConfig):
    DEMO_HISTORY = True  # the warm start, with its showcase battles


def finished(client, task_id=1, agent_ids=(1, 2)):
    body = {"task_id": task_id, "agent_ids": list(agent_ids)}
    battle_id = client.post("/api/battles", json=body).get_json()["battle_id"]
    read_stream(client, battle_id)
    return battle_id


def vote(client, battle_id, pick=0):
    parts = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    pid = None if pick is None else parts[pick]["id"]
    assert (
        client.post(f"/api/battles/{battle_id}/votes", json={"participant_id": pid}).status_code
        == 201
    )


def visitor_of(client):
    with client.session_transaction() as session:
        return session["sid"]


def test_a_vote_shows_only_to_visitors_who_may_see_the_names():
    app = create_app(TestConfig)
    alice, bob = app.test_client(), app.test_client()
    battle_id = finished(alice)
    vote(alice, battle_id)
    store = app.config["STORE"]
    mine = store.vote_log(visitor_of(alice))
    assert [v["battle_id"] for v in mine["votes"]] == [battle_id]
    assert mine["hidden"] == 0
    assert mine["votes"][0]["yours"] is True
    bob.get("/api/health")  # gets a visitor id
    theirs = store.vote_log(visitor_of(bob))
    assert theirs == {"votes": [], "hidden": 1}


def test_once_both_voted_each_sees_both_votes_but_only_their_own_as_yours():
    app = create_app(TestConfig)
    alice, bob = app.test_client(), app.test_client()
    battle_id = finished(alice)
    vote(alice, battle_id, pick=0)
    vote(bob, battle_id, pick=None)
    log = app.config["STORE"].vote_log(visitor_of(bob))["votes"]
    assert len(log) == 2
    assert sorted(v["yours"] for v in log) == [False, True]
    tie = next(v for v in log if v["yours"])
    assert tie["human_pick"] is None and tie["human_label"] is None
    assert all("visitor" not in v for v in log)


def test_a_row_names_the_lanes_the_pick_and_the_judge():
    app = create_app(TestConfig)
    client = app.test_client()
    battle_id = finished(client, agent_ids=(1, 2, 3))
    vote(client, battle_id, pick=1)
    state = client.get(f"/api/battles/{battle_id}").get_json()
    (row,) = app.config["STORE"].vote_log(visitor_of(client))["votes"]
    lanes = state["participants"]
    assert row["lanes"] == [p["display_name"] for p in lanes]
    assert row["human_label"] == lanes[1]["label"] and row["human_pick"] == lanes[1]["display_name"]
    assert row["judge_label"] == state["battle"]["winner_label"]
    assert row["agrees"] == (row["human_label"] == row["judge_label"])
    assert row["voted_at"].endswith("Z") and row["category"] == state["battle"]["task"]["category"]


def test_category_filter_and_public_showcase_votes():
    app = create_app(SeededConfig)
    client = app.test_client()
    client.get("/api/health")
    store = app.config["STORE"]
    log = store.vote_log(visitor_of(client))
    # a new visitor sees only the showcase votes, the blind seeded votes are counted
    assert log["votes"] and log["hidden"] > 0
    assert {v["battle_id"] for v in log["votes"]} <= store._showcase
    category = log["votes"][0]["category"]
    only = store.vote_log(visitor_of(client), category)["votes"]
    assert only and all(v["category"] == category for v in only)
