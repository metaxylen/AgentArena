"""Bradley-Terry ratings next to Elo (S-02, idea from LMArena's arena-rank)."""

import math
import random

import pytest

from src.api.services.scoring import bradley_terry
from tests.demo_helpers import make_client, read_stream


def test_three_wins_in_four_is_a_strength_ratio_of_three():
    games = [("a", "b", 1.0)] * 3 + [("a", "b", 0.0)]
    out = bradley_terry(games, prior=0)
    assert out["a"] - out["b"] == pytest.approx(400 * math.log10(3), abs=1e-6)
    assert (out["a"] + out["b"]) / 2 == pytest.approx(1000)


def test_a_tie_counts_half_a_win_each():
    out = bradley_terry([("a", "b", 1.0), ("a", "b", 0.5), ("a", "b", 0.0)], prior=0)
    assert out["a"] == pytest.approx(out["b"])


def test_order_does_not_matter_unlike_elo():
    games = [("a", "b", 1.0)] * 5 + [("b", "c", 1.0)] * 4 + [("c", "a", 1.0)] * 2
    games += [("a", "c", 0.5), ("b", "a", 1.0)]
    shuffled = games[:]
    random.Random(3).shuffle(shuffled)
    first, second = bradley_terry(games), bradley_terry(shuffled)
    assert first.keys() == second.keys()
    for player in first:
        assert first[player] == pytest.approx(second[player], abs=1e-6)
    assert first["a"] > first["b"] > first["c"]


def test_the_prior_keeps_an_unbeaten_player_finite():
    out = bradley_terry([("a", "b", 1.0)] * 4)
    assert math.isfinite(out["a"]) and math.isfinite(out["b"])
    assert out["a"] > out["b"]


def test_no_games_no_ratings():
    assert bradley_terry([]) == {}


# ---------- GET /api/leaderboard ----------


def rows(client, query=""):
    return client.get(f"/api/leaderboard{query}").get_json()["rows"]


@pytest.mark.parametrize("category", ["all", "math", "reasoning"])
def test_every_row_has_a_bt_rating_on_the_elo_scale(category):
    board = rows(make_client(), f"?category={category}")
    assert all(isinstance(r["bt_rating"], int) for r in board)
    mean = sum(r["elo"] for r in board) / len(board)
    assert sum(r["bt_rating"] for r in board) / len(board) == pytest.approx(mean, abs=1)
    # the seed's best and worst agent keep their place
    by_bt = sorted(board, key=lambda r: r["bt_rating"], reverse=True)
    assert by_bt[0]["slug"] == board[0]["slug"] and by_bt[-1]["slug"] == board[-1]["slug"]


def test_rank_by_bt_sorts_by_bt_rating():
    client = make_client()
    body = client.get("/api/leaderboard?rank_by=bt").get_json()
    assert body["rank_by"] == "bt"
    values = [r["bt_rating"] for r in body["rows"]]
    assert values == sorted(values, reverse=True)


def test_a_vote_moves_the_bt_rating():
    client = make_client()
    before = {r["slug"]: r["bt_rating"] for r in rows(client)}
    battle_id = client.post("/api/battles", json={"task_id": 1, "agent_ids": [5, 1]}).get_json()[
        "battle_id"
    ]
    read_stream(client, battle_id)
    parts = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    client.post(f"/api/battles/{battle_id}/votes", json={"participant_id": parts[0]["id"]})
    after = {r["slug"]: r["bt_rating"] for r in rows(client)}
    assert after != before
