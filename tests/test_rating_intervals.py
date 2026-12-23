"""Bootstrap intervals and rank spread for the Elo ratings (T-412, PLAN.md section 13)."""

import pytest

from src.api.services.scoring import (
    ELO_K,
    ELO_START,
    elo_intervals,
    elo_update,
    rank_spread,
    replay_elo,
    vote_pairs,
)
from tests.demo_helpers import make_battle, make_client, read_stream

# a beats b most of the time, b and c are close, d loses to everyone
GAMES = (
    [("a", "b", 1.0)] * 8
    + [("a", "b", 0.0)] * 2
    + [("b", "c", 1.0)] * 5
    + [("b", "c", 0.0)] * 4
    + [("b", "c", 0.5)]
    + [("a", "d", 1.0)] * 6
    + [("c", "d", 1.0)] * 6
)


def test_replay_elo_is_a_chain_of_elo_updates():
    a, b = elo_update(ELO_START, ELO_START, 1.0, ELO_K)
    b, c = elo_update(b, ELO_START, 0.5, ELO_K)
    assert replay_elo([("a", "b", 1.0), ("b", "c", 0.5)]) == {"a": a, "b": b, "c": c}


def test_replay_elo_of_nothing_is_empty():
    assert replay_elo([]) == {}


def test_intervals_contain_the_point_rating_and_are_deterministic():
    first = elo_intervals(GAMES)
    assert first == elo_intervals(GAMES)
    points = replay_elo(GAMES)
    for player, (point, low, high) in first.items():
        assert point == points[player]
        assert low <= point <= high
        assert low < high
    # a different seed resamples differently
    assert elo_intervals(GAMES, seed=7) != first


def test_a_clear_winner_sits_above_the_loser_and_a_close_pair_overlaps():
    out = elo_intervals(GAMES)
    assert out["a"][1] > out["d"][2]  # a's low is above d's high
    assert out["b"][1] < out["c"][2] and out["c"][1] < out["b"][2]


def test_intervals_of_no_games_are_empty():
    assert elo_intervals([]) == {}


@pytest.mark.parametrize(
    ("intervals", "expected"),
    [
        # a and b overlap, so both can be first or second; c is surely third
        (
            {"a": (1600, 1700), "b": (1550, 1650), "c": (1300, 1400)},
            {"a": (1, 2), "b": (1, 2), "c": (3, 3)},
        ),
        # no overlap: every agent has one rank
        (
            {"a": (1600, 1700), "b": (1400, 1500), "c": (1200, 1300)},
            {"a": (1, 1), "b": (2, 2), "c": (3, 3)},
        ),
        # b overlaps both a and c, a and c do not overlap
        (
            {"a": (1600, 1700), "b": (1450, 1650), "c": (1300, 1500)},
            {"a": (1, 2), "b": (1, 3), "c": (2, 3)},
        ),
        ({"a": (1000, 1000)}, {"a": (1, 1)}),
        ({}, {}),
    ],
)
def test_rank_spread(intervals, expected):
    assert rank_spread(intervals) == expected


def test_vote_pairs_skip_pairs_without_the_pick():
    parts = [{"id": i, "agent": {"slug": s}} for i, s in ((1, "x"), (2, "y"), (3, "z"))]
    assert vote_pairs(parts, 2) == [("x", "y", 0.0), ("y", "z", 1.0)]
    assert vote_pairs(parts, None) == [("x", "y", 0.5), ("x", "z", 0.5), ("y", "z", 0.5)]


# ---------- GET /api/leaderboard ----------


def rows(client, category="all"):
    return client.get(f"/api/leaderboard?category={category}").get_json()["rows"]


@pytest.mark.parametrize("category", ["all", "math", "code", "file_qa", "reasoning"])
def test_every_row_has_an_interval_around_its_elo_and_a_rank_spread(category):
    board = [r for r in rows(make_client(), category) if not r.get("recorded")]
    for row in board:
        assert row["elo_ci_low"] <= row["elo"] <= row["elo_ci_high"]
        assert row["elo_ci_low"] < row["elo_ci_high"]
        assert 1 <= row["rank_low"] <= row["rank_high"] <= len(board)
    assert board[0]["rank_low"] == 1
    assert board[-1]["rank_high"] == len(board)


def test_agents_whose_intervals_overlap_share_ranks():
    board = [r for r in rows(make_client()) if not r.get("recorded")]
    for a in board:
        for b in board:
            if a is not b and a["elo_ci_low"] <= b["elo_ci_high"] <= a["elo_ci_high"]:
                assert a["rank_low"] <= b["rank_high"] and b["rank_low"] <= a["rank_high"]


def test_a_vote_moves_the_interval_with_the_rating():
    client = make_client()
    before = {r["slug"]: r for r in rows(client)}
    battle_id = make_battle(client, agent_ids=(1, 5))
    read_stream(client, battle_id)
    state = client.get(f"/api/battles/{battle_id}").get_json()
    pick = state["participants"][0]["id"]
    client.post(f"/api/battles/{battle_id}/votes", json={"participant_id": pick})
    after = {r["slug"]: r for r in rows(client)}
    changed = [s for s in after if after[s]["elo"] != before[s]["elo"]]
    assert changed
    for slug in changed:
        assert after[slug]["elo_ci_low"] <= after[slug]["elo"] <= after[slug]["elo_ci_high"]


# ---------- battle mode (the backend half of T-411, listed under T-412) ----------


def start(client, mode=None):
    body = {"task_id": 1, "agent_ids": [1, 2]}
    if mode is not None:
        body["mode"] = mode
    return client.post("/api/battles", json=body)


def test_a_battle_is_blind_by_default():
    client = make_client()
    battle_id = start(client).get_json()["battle_id"]
    state = client.get(f"/api/battles/{battle_id}").get_json()
    assert state["battle"]["mode"] == "blind"
    assert all(p["display_name"] is None for p in state["participants"])


def test_a_side_by_side_battle_shows_names_and_takes_no_vote():
    client = make_client()
    battle_id = start(client, "side").get_json()["battle_id"]
    state = client.get(f"/api/battles/{battle_id}").get_json()
    assert state["battle"]["mode"] == "side"
    assert all(p["display_name"] for p in state["participants"])
    read_stream(client, battle_id)
    before = rows(client)
    pick = state["participants"][0]["id"]
    resp = client.post(f"/api/battles/{battle_id}/votes", json={"participant_id": pick})
    assert resp.status_code == 409
    assert rows(client) == before


def test_an_unknown_mode_is_a_bad_request():
    resp = start(make_client(), "loud")
    assert resp.status_code == 400
    assert "mode" in resp.get_json()["error"]["message"]


def test_the_mode_survives_a_restart(tmp_path):
    from tests.test_persistence import app_on

    battle_id = start(app_on(tmp_path / "b.json").test_client(), "side").get_json()["battle_id"]
    second = app_on(tmp_path / "b.json").test_client()
    assert second.get(f"/api/battles/{battle_id}").get_json()["battle"]["mode"] == "side"
