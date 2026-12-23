"""Elo history (S-09): seeded curves, one point per vote, the history route and its privacy."""

from src.api import create_app
from src.api.config import TestConfig
from src.api.demo_store import HISTORY_LIMIT, DemoStore
from src.api.services import scoring
from tests.demo_helpers import make_battle, read_stream


def _history(client, category="all"):
    resp = client.get(f"/api/leaderboard/history?category={category}")
    assert resp.status_code == 200
    return resp.get_json()


def _by_slug(body):
    return {a["slug"]: a for a in body["agents"]}


def _vote(client, battle_id, pick_index=0):
    read_stream(client, battle_id)
    parts = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    pid = None if pick_index is None else parts[pick_index]["id"]
    assert client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": pid}).status_code
    return parts


# ---------- the pure seed curve ----------


def test_seed_curve_starts_at_the_board_mean_and_ends_on_the_seeded_elo():
    rows = {
        "a": {"elo": 1600.0, "wins": 10, "losses": 2, "ties": 1},
        "b": {"elo": 1400.0, "wins": 2, "losses": 10, "ties": 1},
        "c": {"elo": 1500.0, "wins": 0, "losses": 0, "ties": 0},
    }
    curves = scoring.seed_history(rows, rounds=20)
    for slug, row in rows.items():
        points = curves[slug]
        assert points[0] == (0, 1500.0)  # every agent starts the season at the board mean
        assert points[-1][0] == 20 and points[-1][1] == row["elo"]
        xs = [x for x, _ in points]
        assert xs == sorted(set(xs))  # one point per round at most, in order
    assert len(curves["c"]) == 2  # no games: a straight line from the mean to the seed


def test_seed_curve_is_deterministic_and_follows_the_record():
    rows = {
        "w": {"elo": 1560.0, "wins": 12, "losses": 0, "ties": 0},
        "l": {"elo": 1440.0, "wins": 0, "losses": 12, "ties": 0},
    }
    assert scoring.seed_history(rows) == scoring.seed_history(rows)
    winner = [elo for _, elo in scoring.seed_history(rows)["w"]]
    loser = [elo for _, elo in scoring.seed_history(rows)["l"]]
    assert winner == sorted(winner) and loser == sorted(loser, reverse=True)


# ---------- the store ----------


def test_fresh_store_has_a_seeded_curve_for_every_agent_on_every_board(app):
    store = app.config["STORE"]
    for board in ("all", "math", "code", "file_qa", "reasoning"):
        body = store.elo_history(board)
        rows = {r["slug"]: r for r in store.leaderboard(board) if not r.get("recorded")}
        assert {a["slug"] for a in body["agents"]} == set(rows)
        for agent in body["agents"]:
            assert len(agent["points"]) >= 2
            assert agent["points"][-1]["elo"] == rows[agent["slug"]]["elo"] == agent["elo"]
            assert all(p["seed"] and p["battle_id"] is None for p in agent["points"])
        assert body["seed_rounds"] == agent["points"][-1]["seq"]


def test_a_vote_adds_one_point_per_agent_in_the_battle(client):
    before = _by_slug(_history(client))
    battle_id = make_battle(client, task_id=1, agent_ids=[1, 2, 3])
    parts = _vote(client, battle_id, 0)
    after = _by_slug(_history(client))
    board = {r["slug"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}
    played = {s for s, a in after.items() if len(a["points"]) == len(before[s]["points"]) + 1}
    assert len(played) == len(parts) == 3
    seqs = {after[s]["points"][-1]["seq"] for s in played}
    assert len(seqs) == 1  # one vote = one step on the x axis for everybody in it
    for slug in played:
        last = after[slug]["points"][-1]
        assert last["battle_id"] == battle_id  # the visitor's own vote is named
        assert last["seed"] is False and isinstance(last["at"], float)
        assert last["elo"] == board[slug]["elo"]
    winner = next(s for s in played if after[s]["elo"] > before[s]["elo"])
    assert winner


def test_category_board_counts_only_its_category(client):
    math_before = _by_slug(_history(client, "math"))
    code_before = _by_slug(_history(client, "code"))
    battle_id = make_battle(client, task_id=1, agent_ids=[1, 2])  # task 1 is a math task
    _vote(client, battle_id, None)
    assert _by_slug(_history(client, "code")) == code_before
    math_after = _by_slug(_history(client, "math"))
    assert sum(len(a["points"]) for a in math_after.values()) == 2 + sum(
        len(a["points"]) for a in math_before.values()
    )


def test_other_visitors_see_the_point_but_not_the_battle(app):
    voter, other = app.test_client(), app.test_client()
    battle_id = make_battle(voter, agent_ids=[1, 2])
    _vote(voter, battle_id, 1)
    mine = [p for a in _history(voter)["agents"] for p in a["points"] if not p["seed"]]
    theirs = [p for a in _history(other)["agents"] for p in a["points"] if not p["seed"]]
    assert {p["battle_id"] for p in mine} == {battle_id}
    assert {p["battle_id"] for p in theirs} == {None}  # a blind battle stays blind
    assert [p["elo"] for p in mine] == [p["elo"] for p in theirs]


def test_history_keeps_the_last_points_only():
    store = DemoStore(TestConfig.DATA_DIR, time_scale=0)
    battle_id = store.create_battle(1, [1, 2])
    store.mark_finished(battle_id)
    battle = store._battles[battle_id]
    for n in range(HISTORY_LIMIT + 5):
        store._record_vote(battle, None, f"v{n}", 1000.0 + n)
    points = _by_slug(store.elo_history("all"))["gemini-flash"]["points"]
    assert len(points) == HISTORY_LIMIT
    assert not any(p["seed"] for p in points)


def test_history_comes_back_after_a_restart(tmp_path):
    config = type("Saving", (TestConfig,), {"BATTLES_FILE": str(tmp_path / "b.json")})
    first = create_app(config).test_client()
    battle_id = make_battle(first, agent_ids=[1, 3])
    _vote(first, battle_id, 0)
    before = _history(first)
    second = create_app(config).test_client()
    after = _history(second)
    strip = [  # the new visitor did not vote, so battle ids are hidden
        [{**p, "battle_id": None} for p in a["points"]] for a in before["agents"]
    ]
    assert [a["points"] for a in after["agents"]] == strip


def test_warm_start_votes_extend_the_seed_curves(tmp_path):
    config = type("Warm", (TestConfig,), {"BATTLES_FILE": str(tmp_path / "b.json")})
    body = _history(create_app(config).test_client())
    votes = [p for a in body["agents"] for p in a["points"] if not p["seed"]]
    assert votes and all(p["seq"] > body["seed_rounds"] for p in votes)


def test_history_route_rejects_an_unknown_category(client):
    resp = client.get("/api/leaderboard/history?category=arena_hard")
    assert resp.status_code == 400
    assert resp.get_json()["error"]["code"] == "bad_request"


def test_history_rows_carry_name_and_colour(client):
    body = _history(client)
    assert body["category"] == "all"
    agent = body["agents"][0]
    for key in ("agent_id", "slug", "display_name", "color", "elo", "points"):
        assert key in agent
