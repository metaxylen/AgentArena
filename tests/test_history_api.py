"""Battle history and agent card API (T-416, PLAN.md section 13)."""

import pytest

from tests.demo_helpers import make_battle, make_client, read_stream


def finished(client, task_id=1, agent_ids=(1, 2), mode=None):
    body = {"task_id": task_id, "agent_ids": list(agent_ids)}
    if mode:
        body["mode"] = mode
    battle_id = client.post("/api/battles", json=body).get_json()["battle_id"]
    read_stream(client, battle_id)
    return battle_id


def vote(client, battle_id, pick=0):
    parts = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    pid = None if pick is None else parts[pick]["id"]
    client.post(f"/api/battles/{battle_id}/votes", json={"participant_id": pid})
    return pid


def history(client, query=""):
    resp = client.get(f"/api/battles/history{query}")
    assert resp.status_code == 200
    return resp.get_json()


def test_history_lists_finished_battles_newest_first_and_hides_names():
    client = make_client()
    first = finished(client)
    second = finished(client, task_id=3, agent_ids=(3, 4, 5))
    make_battle(client)  # pending: left out by default
    body = history(client)
    assert body["status"] == "finished" and body["total"] == 2
    assert [b["id"] for b in body["battles"]] == [second, first]
    item = body["battles"][0]
    assert {"id", "task", "mode", "status", "created_at", "winner_label", "voted", "my_vote"} <= (
        item.keys()
    )
    assert item["task"].keys() == {"id", "title", "category", "difficulty"}
    assert item["voted"] is False and item["my_vote"] is None
    assert [p["label"] for p in item["participants"]] == ["A", "B", "C"]
    assert all(p["display_name"] is None and p["agent_id"] is None for p in item["participants"])
    assert item["created_at"].endswith("Z")


def test_history_shows_names_and_the_visitors_own_vote_after_voting():
    client = make_client()
    battle_id = finished(client)
    pid = vote(client, battle_id)
    item = history(client)["battles"][0]
    assert item["voted"] is True
    pick = next(p for p in item["participants"] if p["id"] == pid)
    assert item["my_vote"] == {"participant_id": pid, "label": pick["label"]}
    assert all(p["display_name"] and p["agent_id"] for p in item["participants"])
    # another visitor still sees the battle blind
    other = history(client.application.test_client())["battles"][0]
    assert other["voted"] is False and other["my_vote"] is None
    assert all(p["display_name"] is None for p in other["participants"])


def test_a_tie_vote_and_a_side_battle():
    client = make_client()
    tie = finished(client)
    vote(client, tie, pick=None)
    side = finished(client, mode="side")
    items = {b["id"]: b for b in history(client)["battles"]}
    assert items[tie]["my_vote"] == {"participant_id": None, "label": None}
    assert items[side]["mode"] == "side" and items[side]["voted"] is False
    assert all(p["display_name"] for p in items[side]["participants"])


@pytest.mark.parametrize(
    ("query", "ids"),
    [
        ("", [3, 2, 1]),
        ("?status=all", [4, 3, 2, 1]),
        ("?status=pending", [4]),
        ("?category=math", [2, 1]),
        ("?category=code", [3]),
        ("?limit=2", [3, 2]),
        ("?limit=2&offset=2", [1]),
        ("?offset=5", []),
    ],
)
def test_history_filters_and_paging(query, ids):
    client = make_client()
    finished(client, task_id=1)
    finished(client, task_id=2)
    code = next(t["id"] for t in client.get("/api/tasks?category=code").get_json()["tasks"])
    finished(client, task_id=code)
    make_battle(client)
    body = history(client, query)
    assert [b["id"] for b in body["battles"]] == ids
    assert body["total"] == {"?status=all": 4, "?status=pending": 1}.get(
        query, {"?category=math": 2, "?category=code": 1}.get(query, 3)
    )


@pytest.mark.parametrize(
    "query",
    ["?status=done", "?category=poetry", "?limit=0", "?limit=101", "?limit=x", "?offset=-1"],
)
def test_history_bad_queries(query):
    resp = make_client().get(f"/api/battles/history{query}")
    assert resp.status_code == 400
    assert resp.get_json()["error"]["code"] == "bad_request"


# ---------- agent card ----------


def card(client, agent_id):
    resp = client.get(f"/api/agents/{agent_id}")
    assert resp.status_code == 200
    return resp.get_json()


def test_agent_card_shape():
    body = card(make_client(), 1)
    assert body["agent"]["slug"] == "gemini-flash"
    overall = body["overall"]
    assert overall["elo_ci_low"] <= overall["elo"] <= overall["elo_ci_high"]
    assert {"avg_score", "avg_duration_ms", "avg_cost_usd", "win_rate", "rank_low"} <= (
        overall.keys()
    )
    assert [c["category"] for c in body["categories"]] == ["math", "code", "file_qa", "reasoning"]
    assert body["opponents"] == [] and body["recent_battles"] == []


def test_agent_card_opponents_and_recent_battles_only_after_a_vote():
    client = make_client()
    blind = finished(client, agent_ids=(1, 5))
    assert card(client, 1)["recent_battles"] == []  # not voted: would leak who played
    seen = [finished(client, agent_ids=(1, 5)) for _ in range(6)]
    for battle_id in seen:
        vote(client, battle_id)
    body = card(client, 1)
    assert [b["id"] for b in body["recent_battles"]] == seen[::-1][:5]
    assert blind not in [b["id"] for b in body["recent_battles"]]
    [opponent] = body["opponents"]
    assert opponent["slug"] == "mock-guesser"
    assert opponent["games"] == 6 and opponent["wins"] + opponent["losses"] == 6


def test_agent_card_unknown_id_is_404():
    resp = make_client().get("/api/agents/999")
    assert resp.status_code == 404
    assert resp.get_json()["error"]["code"] == "not_found"


def test_created_at_survives_a_restart_and_old_saves_use_the_first_vote(tmp_path):
    import json

    from tests.test_persistence import app_on

    path = tmp_path / "b.json"
    client = app_on(path).test_client()
    battle_id = finished(client)
    stamp = history(client)["battles"][0]["created_at"]
    assert history(app_on(path).test_client())["battles"][0]["created_at"] == stamp

    data = json.loads(path.read_text())
    entry = data["battles"][0]
    del entry["created_at"]
    entry["votes"] = [{"visitor": "demo", "participant_id": battle_id * 10 + 1, "at": 0.0}]
    path.write_text(json.dumps(data))
    restored = history(app_on(path).test_client())["battles"][0]
    assert restored["created_at"] == "1970-01-01T00:00:00Z"
