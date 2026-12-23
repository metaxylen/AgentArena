"""Efficiency rankings, judge agreement and the win matrix (T-414, PLAN.md section 13)."""

import pytest

from src.api.services.scoring import (
    judge_agreement,
    quality_per_dollar,
    sort_rows,
    steps_per_solve,
    win_matrix,
)
from tests.demo_helpers import make_battle, make_client, read_stream


@pytest.mark.parametrize(
    ("score", "cost", "expected"),
    [(90.0, 0.001, 90000.0), (50.0, 0.0005, 100000.0), (80.0, 0.0, None), (0.0, 0.01, 0.0)],
)
def test_quality_per_dollar(score, cost, expected):
    assert quality_per_dollar(score, cost) == expected


ROWS = [
    {"slug": "a", "elo": 1500, "avg_score": 90.0, "quality_per_dollar": 90000.0, "steps": 3.0},
    {"slug": "b", "elo": 1600, "avg_score": 70.0, "quality_per_dollar": None, "steps": None},
    {"slug": "c", "elo": 1400, "avg_score": 50.0, "quality_per_dollar": 100000.0, "steps": 2.0},
    {"slug": "d", "elo": 1300, "avg_score": 80.0, "quality_per_dollar": None, "steps": 4.5},
]


@pytest.mark.parametrize(
    ("rank_by", "order"),
    [
        ("elo", ["b", "a", "c", "d"]),
        # free agents first (by score alone), then score per dollar
        ("quality_per_dollar", ["d", "b", "c", "a"]),
        # fewest steps first; agents without a solve last, by Elo
        ("steps_per_solve", ["c", "a", "d", "b"]),
    ],
)
def test_sort_rows(rank_by, order):
    rows = [{**r, "steps_per_solve": r["steps"]} for r in ROWS]
    assert [r["slug"] for r in sort_rows(rows, rank_by)] == order


def runs(*pairs):
    return [{"outcome": outcome, "steps": steps} for outcome, steps in pairs]


@pytest.mark.parametrize(
    ("runs_", "expected"),
    [
        (runs(("right", 3), ("right", 4), ("wrong", 8)), 3.5),
        (runs(("wrong", 2), ("error", 1)), None),
        ([], None),
        (runs(("right", 2), ("right", 2), ("right", 3)), 2.3),
    ],
)
def test_steps_per_solve(runs_, expected):
    assert steps_per_solve(runs_) == expected


@pytest.mark.parametrize(
    ("votes", "expected"),
    [
        ([("A", "A"), ("B", "A"), (None, None), ("A", None)], 50.0),
        ([("A", "A")], 100.0),
        ([], None),
    ],
)
def test_judge_agreement(votes, expected):
    assert judge_agreement(votes) == expected


def test_win_matrix_counts_each_pair_from_both_sides():
    games = [("a", "b", 1.0), ("a", "b", 1.0), ("b", "a", 1.0), ("a", "c", 0.5), ("x", "a", 1)]
    cells = win_matrix(games, ["a", "b", "c"])
    assert cells["a"]["b"] == {"wins": 2, "losses": 1, "ties": 0, "games": 3, "win_rate": 66.7}
    assert cells["b"]["a"] == {"wins": 1, "losses": 2, "ties": 0, "games": 3, "win_rate": 33.3}
    assert cells["a"]["c"]["win_rate"] == 50.0 and cells["c"]["a"]["ties"] == 1
    assert cells["b"]["c"] == {"wins": 0, "losses": 0, "ties": 0, "games": 0, "win_rate": None}
    assert cells["a"]["a"] is None


# ---------- routes ----------


def voted_battle(client, agent_ids=(1, 2, 5), pick=0):
    battle_id = make_battle(client, agent_ids=agent_ids)
    read_stream(client, battle_id)
    parts = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    client.post(f"/api/battles/{battle_id}/votes", json={"participant_id": parts[pick]["id"]})
    return battle_id


def board(client, query=""):
    resp = client.get(f"/api/leaderboard{query}")
    assert resp.status_code == 200
    return resp.get_json()


@pytest.mark.parametrize("rank_by", ["elo", "quality_per_dollar", "steps_per_solve"])
def test_leaderboard_ranks_by_each_key(rank_by):
    client = make_client()
    voted_battle(client)
    body = board(client, f"?rank_by={rank_by}")
    assert body["rank_by"] == rank_by
    rows = body["rows"]
    assert len(rows) == 12  # 8 seeded and 4 recorded agents
    assert [r["slug"] for r in rows] == [r["slug"] for r in sort_rows(rows, rank_by)]
    for row in rows:
        assert {"quality_per_dollar", "steps_per_solve", "judge_agreement"} <= row.keys()


def test_default_rank_is_elo_and_bad_rank_by_is_400():
    client = make_client()
    assert board(client)["rank_by"] == "elo"
    resp = client.get("/api/leaderboard?rank_by=vibes")
    assert resp.status_code == 400
    assert "rank_by" in resp.get_json()["error"]["message"]


def test_free_agents_have_no_quality_per_dollar_and_lead_that_ranking():
    rows = board(make_client(), "?rank_by=quality_per_dollar")["rows"]
    free = [r for r in rows if r["avg_cost_usd"] == 0]
    assert free and all(r["quality_per_dollar"] is None for r in free)
    assert rows[0]["avg_cost_usd"] == 0


def test_steps_and_agreement_come_from_battles_and_votes():
    client = make_client()
    before = {r["slug"]: r for r in board(client)["rows"]}
    assert all(
        r["steps_per_solve"] is None and r["judge_agreement"] is None for r in before.values()
    )
    voted_battle(client)
    after = {r["slug"]: r for r in board(client)["rows"]}
    played = [s for s in after if after[s]["battles"] != before[s]["battles"]]
    assert len(played) == 3
    for slug in played:
        assert after[slug]["judge_agreement"] in (0.0, 100.0)
    # the category board of the battle's task counts it too, another board does not
    math = {r["slug"]: r for r in board(client, "?category=math")["rows"]}
    code = {r["slug"]: r for r in board(client, "?category=code")["rows"]}
    assert all(math[s]["judge_agreement"] is not None for s in played)
    assert all(code[s]["judge_agreement"] is None for s in played)


def test_matrix_shape_and_votes():
    client = make_client()
    voted_battle(client, agent_ids=(1, 5), pick=0)
    body = client.get("/api/leaderboard/matrix").get_json()
    assert body["category"] == "all"
    slugs = [a["slug"] for a in body["agents"]]
    assert len(slugs) == 8 and len(body["cells"]) == 8
    assert all(len(row) == 8 for row in body["cells"])
    i, j = slugs.index("gemini-flash"), slugs.index("mock-guesser")
    assert body["cells"][i][i] is None
    a, b = body["cells"][i][j], body["cells"][j][i]
    assert a["games"] == b["games"] == 1
    assert a["wins"] == b["losses"] and a["losses"] == b["wins"]


def test_matrix_category_and_bad_category():
    client = make_client()
    assert client.get("/api/leaderboard/matrix?category=code").get_json()["category"] == "code"
    assert client.get("/api/leaderboard/matrix?category=nope").status_code == 400
