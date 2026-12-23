"""Demo app: JSON routes, the scripted SSE battle stream and votes.

The stream normally sleeps between events; STREAM_TIME_SCALE=0 makes it instant in tests.
"""

import pytest

from src.api import create_app
from src.api.config import TestConfig
from tests.demo_helpers import make_battle, make_client, read_stream

# PLAN.md section 9.3, the only event types the stream may use.
EVENT_TYPES = {
    "battle_started",
    "agent_started",
    "model_call",
    "tool_call",
    "tool_result",
    "agent_finished",
    "agent_error",
    "judging_started",
    "judge_result",
    "battle_finished",
}


@pytest.fixture()
def client():
    return make_client()


# ---------- tasks and agents ----------


def test_tasks_shape_and_no_answers(client):
    tasks = client.get("/api/tasks").get_json()["tasks"]
    assert len(tasks) == 22
    for task in tasks:
        assert {
            "id",
            "slug",
            "title",
            "category",
            "difficulty",
            "prompt",
            "check_type",
        } <= task.keys()
        assert "solution" not in task and "expected_answer" not in task


def test_tasks_category_filter_and_bad_category(client):
    math = client.get("/api/tasks?category=math").get_json()["tasks"]
    assert math and {t["category"] for t in math} == {"math"}
    resp = client.get("/api/tasks?category=nope")
    assert resp.status_code == 400
    assert resp.get_json()["error"]["code"] == "bad_request"


def test_single_task_and_404(client):
    assert client.get("/api/tasks/1").get_json()["task"]["id"] == 1
    resp = client.get("/api/tasks/999")
    assert resp.status_code == 404
    assert resp.get_json()["error"]["code"] == "not_found"


def test_agents_shape_and_one_disabled(client):
    agents = client.get("/api/agents").get_json()["agents"]
    for agent in agents:
        assert {"id", "slug", "display_name", "provider", "model", "enabled"} <= agent.keys()
    assert any(not a["enabled"] for a in agents)
    assert sum(a["enabled"] for a in agents) >= 4


# ---------- leaderboard ----------


def test_leaderboard_shape_and_order(client):
    rows = client.get("/api/leaderboard").get_json()["rows"]
    rows = [r for r in rows if not r.get("recorded")]  # unrated, listed last (T-519)
    assert len(rows) == 8
    keys = {
        "agent_id",
        "display_name",
        "elo",
        "battles",
        "wins",
        "losses",
        "ties",
        "win_rate",
        "avg_score",
        "avg_duration_ms",
        "avg_cost_usd",
        "vote_win_rate",
    }
    assert all(keys <= row.keys() for row in rows)
    elos = [row["elo"] for row in rows]
    assert elos == sorted(elos, reverse=True)


def test_leaderboard_category_and_bad_category(client):
    assert client.get("/api/leaderboard?category=code").status_code == 200
    assert client.get("/api/leaderboard?category=nope").status_code == 400


def test_arena_reference_route(client):
    ref = client.get("/api/arena-reference").get_json()
    assert {"source", "dates", "agent", "text", "webdev", "matches"} <= ref.keys()


# ---------- creating battles ----------


@pytest.mark.parametrize(
    "body, status",
    [
        ({"task_id": 1, "agent_ids": [1]}, 400),  # too few agents
        ({"task_id": 1, "agent_ids": [1, 2, 3, 4, 5]}, 400),  # too many
        ({"task_id": 1, "agent_ids": [1, 1]}, 400),  # duplicate
        ({"task_id": 1}, 400),  # missing agents
        ({"task_id": 1, "agent_ids": [1, 7]}, 400),  # agent 7 is disabled
        ({"task_id": 999, "agent_ids": [1, 2]}, 404),
        ({"task_id": 1, "agent_ids": [1, 999]}, 404),
        ({"task_id": True, "agent_ids": [1, 2]}, 400),  # a boolean is not an id
        ({"task_id": 1, "agent_ids": [True, 2]}, 400),
    ],
)
def test_create_battle_validation(client, body, status):
    resp = client.post("/api/battles", json=body)
    assert resp.status_code == status
    assert "error" in resp.get_json()


def test_battle_state_is_blind_and_has_the_documented_shape(client):
    battle_id = make_battle(client)
    data = client.get(f"/api/battles/{battle_id}").get_json()
    battle = data["battle"]
    assert battle["id"] == battle_id
    assert battle["status"] == "pending"
    assert battle["voted"] is False
    assert {"id", "title", "category"} <= battle["task"].keys()
    assert [p["label"] for p in data["participants"]] == ["A", "B", "C"]
    assert all(p["display_name"] is None and p["model"] is None for p in data["participants"])
    assert data["last_event_id"] >= 0


def test_unknown_battle_is_404_json(client):
    resp = client.get("/api/battles/9999")
    assert resp.status_code == 404
    assert resp.get_json()["error"]["code"] == "not_found"


def test_latest_battles_list(client):
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    battles = client.get("/api/battles").get_json()["battles"]
    assert (
        battles
        and {"id", "task_id", "task_title", "category", "agents", "winner", "time_ago"}
        <= battles[0].keys()
    )


def test_latest_and_history_name_the_same_winner(client):
    """A vote against the judge must not turn the voted agent into the home page's winner."""
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    state = client.get(f"/api/battles/{battle_id}").get_json()
    judged = state["battle"]["winner_label"]
    loser = next(p for p in state["participants"] if p["label"] != judged)
    client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": loser["id"]})

    latest = client.get("/api/battles").get_json()["battles"][0]
    [row] = [
        b
        for b in client.get("/api/battles/history?limit=100").get_json()["battles"]
        if b["id"] == battle_id
    ]
    named = {p["label"]: p["display_name"] for p in row["participants"]}
    assert latest["winner"] == named.get(row["winner_label"], "Tie")
    assert latest["your_pick"] == named[loser["label"]] != latest["winner"]


# ---------- the stream ----------


def test_stream_uses_only_93_events_and_ends_with_battle_finished(client):
    events = read_stream(client, make_battle(client))
    assert {e["type"] for e in events} <= EVENT_TYPES
    assert events[0]["type"] == "battle_started"
    assert events[-1]["type"] == "battle_finished"
    assert [e["id"] for e in events] == list(range(len(events)))
    assert any(e["type"] == "judging_started" for e in events)
    assert sum(e["type"] == "judge_result" for e in events) == 1


def test_stream_payloads_follow_the_contract(client):
    events = read_stream(client, make_battle(client))
    started = events[0]["data"]
    assert started["labels"] == ["A", "B", "C"] and started["task_title"]
    for e in events:
        if e["type"] not in {
            "battle_started",
            "judging_started",
            "judge_result",
            "battle_finished",
        }:
            assert e["data"]["participant_label"] in "ABC"
    finished = [e for e in events if e["type"] in {"agent_finished", "agent_error"}]
    assert len(finished) == 3  # every lane ends with an answer or an error
    judge = next(e for e in events if e["type"] == "judge_result")["data"]
    assert [v["label"] for v in judge["verdicts"]] == ["A", "B", "C"]
    assert {"check_passed", "judge_score", "reason", "final_score"} <= judge["verdicts"][0].keys()
    assert events[-1]["data"]["status"] == "finished"


def test_stream_is_deterministic_per_battle_id(client):
    battle_id = make_battle(client)
    assert read_stream(client, battle_id) == read_stream(client, battle_id)


def test_stream_resumes_after_last_event_id(client):
    battle_id = make_battle(client)
    full = read_stream(client, battle_id)
    rest = read_stream(client, battle_id, headers={"Last-Event-ID": "4"})
    assert rest == full[5:]


def test_different_battles_produce_different_streams(client):
    first = read_stream(client, make_battle(client, task_id=1, agent_ids=(1, 2, 3)))
    second = read_stream(client, make_battle(client, task_id=8, agent_ids=(1, 2, 4)))
    tools_first = {e["data"].get("tool") for e in first if e["type"] == "tool_call"}
    tools_second = {e["data"].get("tool") for e in second if e["type"] == "tool_call"}
    assert "file_read" in tools_second and "file_read" not in tools_first
    assert first[0]["data"]["task_title"] != second[0]["data"]["task_title"]


def test_every_category_plays_a_complete_battle(client):
    for task_id in (1, 4, 7, 10, 13):  # math, code, file_qa, reasoning, arena_hard
        events = read_stream(client, make_battle(client, task_id=task_id, agent_ids=(1, 2, 4, 5)))
        assert events[-1]["type"] == "battle_finished"
        assert len([e for e in events if e["type"] == "agent_started"]) == 4


def test_stream_404_for_unknown_battle(client):
    assert client.get("/api/battles/9999/stream").status_code == 404


# ---------- votes ----------


def test_vote_before_the_battle_finished_is_409(client):
    battle_id = make_battle(client)
    resp = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    assert resp.status_code == 409


def test_vote_reveals_names_and_changes_the_leaderboard(client):
    before = {r["agent_id"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}
    battle_id = make_battle(client, task_id=1, agent_ids=(1, 2, 3))
    read_stream(client, battle_id)
    participants = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    pick = participants[0]

    resp = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": pick["id"]})
    assert resp.status_code == 201
    reveal = resp.get_json()["reveal"]
    assert [r["label"] for r in reveal] == ["A", "B", "C"]
    assert all(r["display_name"] and r["model"] for r in reveal)

    after = {r["agent_id"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}
    winner_id = next(a for a in (1, 2, 3) if after[a]["display_name"] == reveal[0]["display_name"])
    loser_ids = [a for a in (1, 2, 3) if a != winner_id]
    assert after[winner_id]["elo"] > before[winner_id]["elo"]
    assert all(after[a]["elo"] < before[a]["elo"] for a in loser_ids)
    assert after[winner_id]["battles"] == before[winner_id]["battles"] + 1

    # blind no more: the battle state now names the agents and says the visitor voted
    state = client.get(f"/api/battles/{battle_id}").get_json()
    assert state["battle"]["voted"] is True
    assert all(p["display_name"] for p in state["participants"])


def test_tie_vote_moves_ties_not_wins(client):
    before = {r["agent_id"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}
    battle_id = make_battle(client, agent_ids=(1, 2))
    read_stream(client, battle_id)
    assert (
        client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None}).status_code
        == 201
    )
    after = {r["agent_id"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}
    assert after[1]["ties"] == before[1]["ties"] + 1 and after[1]["wins"] == before[1]["wins"]


def test_second_vote_and_bad_participant(client):
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    assert (
        client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": 123456}).status_code
        == 400
    )
    assert (
        client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None}).status_code
        == 201
    )
    assert (
        client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None}).status_code
        == 409
    )


def test_voted_battle_shows_up_in_latest_battles(client):
    battle_id = make_battle(client, agent_ids=(1, 2))
    read_stream(client, battle_id)
    client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    newest = client.get("/api/battles").get_json()["battles"][0]
    assert newest["id"] == f"b-{battle_id}" and newest["time_ago"] == "just now"


# ---------- review fixes (PR #84) ----------


def _board_sums_match(client):
    for category in ("all", "math", "code", "file_qa", "reasoning"):
        for row in client.get(f"/api/leaderboard?category={category}").get_json()["rows"]:
            assert row["wins"] + row["losses"] + row["ties"] == row["battles"], (category, row)


@pytest.mark.parametrize("agent_ids", [(1, 2, 3), (1, 2, 3, 4)])
def test_multi_agent_vote_keeps_wins_losses_ties_equal_to_battles(client, agent_ids):
    _board_sums_match(client)
    for task_id in (1, 4, 8):
        battle_id = make_battle(client, task_id=task_id, agent_ids=agent_ids)
        read_stream(client, battle_id)
        pick = client.get(f"/api/battles/{battle_id}").get_json()["participants"][1]["id"]
        client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": pick})
        battle_id = make_battle(client, task_id=task_id, agent_ids=agent_ids)
        read_stream(client, battle_id)
        client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    _board_sums_match(client)


def test_multi_agent_vote_gives_one_win_and_the_rest_losses(client):
    before = {r["agent_id"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}
    battle_id = make_battle(client, agent_ids=(1, 2, 3))
    read_stream(client, battle_id)
    pick = client.get(f"/api/battles/{battle_id}").get_json()["participants"][0]["id"]
    reveal = client.post(
        f"/api/battles/{battle_id}/vote", json={"participant_id": pick}
    ).get_json()["reveal"]
    after = {r["agent_id"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}
    wins = [after[a]["wins"] - before[a]["wins"] for a in (1, 2, 3)]
    losses = [after[a]["losses"] - before[a]["losses"] for a in (1, 2, 3)]
    assert sorted(wins) == [0, 0, 1] and sorted(losses) == [0, 1, 1]
    winner = next(a for a in (1, 2, 3) if after[a]["wins"] > before[a]["wins"])
    assert reveal[0]["display_name"] == after[winner]["display_name"]


@pytest.mark.parametrize("last_id", ["999", "-3", "-1"])
def test_stream_clamps_odd_last_event_id(client, last_id):
    battle_id = make_battle(client)
    full = read_stream(client, battle_id)
    resp = client.get(f"/api/battles/{battle_id}/stream", headers={"Last-Event-ID": last_id})
    assert resp.status_code == 200
    body = resp.get_data(as_text=True)
    if last_id == "999":
        assert body == ""
    else:
        assert read_stream(client, battle_id, headers={"Last-Event-ID": last_id}) == full


@pytest.mark.parametrize("raw", ["[1]", "5", '"x"', "null"])
def test_non_object_json_bodies_are_400_json(client, raw):
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    for url in ("/api/battles", f"/api/battles/{battle_id}/vote"):
        resp = client.post(url, data=raw, content_type="application/json")
        assert resp.status_code == 400
        assert resp.get_json()["error"]["code"] == "bad_request"


def test_boolean_participant_id_is_400(client):
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    resp = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": True})
    assert resp.status_code == 400


def test_battle_is_votable_once_the_judge_result_was_sent(client):
    battle_id = make_battle(client)
    resp = client.get(f"/api/battles/{battle_id}/stream", buffered=False)
    seen = ""
    for chunk in resp.response:
        seen += chunk.decode() if isinstance(chunk, bytes) else chunk
        if "event: judge_result" in seen:
            break  # the client goes away before battle_finished arrives
    vote = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    resp.close()
    assert vote.status_code == 201


def test_voted_battle_time_ago_ages(client, monkeypatch):
    from src.api import demo_store

    battle_id = make_battle(client, agent_ids=(1, 2))
    read_stream(client, battle_id)
    now = demo_store.time.time()
    monkeypatch.setattr(demo_store.time, "time", lambda: now)
    client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    newest = client.get("/api/battles").get_json()["battles"][0]
    assert newest["time_ago"] == "just now" and "voted_at" not in newest
    monkeypatch.setattr(demo_store.time, "time", lambda: now + 5 * 60 + 5)
    assert client.get("/api/battles").get_json()["battles"][0]["time_ago"] == "5 min ago"
    monkeypatch.setattr(demo_store.time, "time", lambda: now + 3 * 3600 + 5)
    assert client.get("/api/battles").get_json()["battles"][0]["time_ago"] == "3 h ago"


def test_latest_battles_list_is_capped():
    # 60 battles from one visitor: switch the per-visitor rate limit (T-208) off for this test
    config = type("NoLimitConfig", (TestConfig,), {"BATTLES_PER_SESSION_PER_HOUR": None})
    client = create_app(config).test_client()
    for _ in range(60):
        battle_id = make_battle(client, agent_ids=(1, 2))
        read_stream(client, battle_id)
        client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    assert len(client.get("/api/battles").get_json()["battles"]) <= 50
    assert client.get("/api/battles").get_json()["battles"][0]["id"] == f"b-{battle_id}"


def _task():
    return {"check_type": "exact", "solution": {"answer": "42"}}


def _run(label, cost, ms=1000):
    return {
        "label": label,
        "outcome": "right",
        "jitter": 0,
        "duration_ms": ms,
        "cost_usd": cost,
        "steps": 2,
    }


def test_free_cheapest_agent_does_not_give_full_cost_points_to_pricey_ones():
    from src.api.services.scoring import score_scripted_runs

    verdicts, _ = score_scripted_runs(_task(), [_run("A", 0.0), _run("B", 0.5)])
    by_label = {v["label"]: v["final_score"] for v in verdicts}
    assert by_label["A"] == 100.0  # right, fastest (tie on time), free
    assert by_label["B"] == 85.0  # right and as fast, but no cost points


def test_vote_on_a_battle_that_does_not_exist_is_404_json(client):
    resp = client.post("/api/battles/999999/vote", json={"participant_id": None})
    assert resp.status_code == 404
    assert resp.get_json()["error"]["code"] == "not_found"


def test_stream_waits_between_events_when_the_time_scale_is_above_zero(monkeypatch):
    waits = []
    monkeypatch.setattr("src.api.routes.api.time.sleep", waits.append)
    client = create_app(
        {
            **{k: getattr(TestConfig, k) for k in dir(TestConfig) if k.isupper()},
            "STREAM_TIME_SCALE": 1,
        }
    ).test_client()
    battle_id = make_battle(client)
    events = read_stream(client, battle_id)
    assert waits and all(w > 0 for w in waits)
    assert len(waits) < len(events)  # events at the same agent time are not delayed
