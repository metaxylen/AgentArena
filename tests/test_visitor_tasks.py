"""Visitors submit their own tasks (S-03): judge-only, no expected answer, no tools, no files.

A submitted task joins the catalog for everyone. The scripted demo has no answers for it, so a
battle on it shows no answers and no verdict, takes no vote and never reaches the leaderboard.
"""

import json
import re

import pytest

from src.api import create_app
from src.api.config import TestConfig
from src.api.demo_store import VISITOR_TASK_FIRST_ID
from tests.demo_helpers import make_battle, read_stream

TASK = {
    "title": "Plan a 3-day Ankara trip",
    "prompt": "Plan three days in Ankara for a student on a small budget, with one museum a day.",
    "category": "reasoning",
    "difficulty": "easy",
}


def submit(client, **changes):
    return client.post("/api/tasks", json={**TASK, **changes})


def test_a_submitted_task_is_judge_only_and_joins_the_catalog(client):
    response = submit(client)
    assert response.status_code == 201
    task = response.get_json()["task"]
    assert task["id"] == VISITOR_TASK_FIRST_ID
    assert task["check_type"] == "judge_only"
    assert task["submitted"] is True
    assert task["source"] == {"label": "Submitted by a visitor"}
    assert {k: task[k] for k in TASK} == TASK
    assert "solution" not in task
    listed = client.get("/api/tasks?category=reasoning").get_json()["tasks"]
    assert task in listed
    assert client.get(f"/api/tasks/{task['id']}").get_json()["task"] == task


def test_catalog_tasks_are_not_marked_submitted(client):
    tasks = client.get("/api/tasks").get_json()["tasks"]
    assert all(t.get("submitted") is None for t in tasks)


def test_title_and_prompt_are_trimmed_and_difficulty_defaults_to_medium(client):
    body = {k: v for k, v in TASK.items() if k != "difficulty"}
    body["title"] = "  " + TASK["title"] + "  "
    task = client.post("/api/tasks", json=body).get_json()["task"]
    assert task["title"] == TASK["title"]
    assert task["difficulty"] == "medium"


@pytest.mark.parametrize(
    "changes",
    [
        {"title": "abc"},
        {"title": "x" * 81},
        {"title": 5},
        {"prompt": "too short"},
        {"prompt": "x" * 1501},
        {"prompt": None},
        {"category": "file_qa"},  # no files: a visitor task cannot ship a bundle
        {"category": "poetry"},
        {"difficulty": "extreme"},
    ],
)
def test_bad_fields_are_rejected(client, changes):
    response = submit(client, **changes)
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "bad_request"


def test_a_body_that_is_not_an_object_is_rejected(client):
    assert client.post("/api/tasks", json=["x"]).status_code == 400


def test_a_visitor_may_submit_five_tasks_an_hour():
    client = create_app(TestConfig).test_client()
    for n in range(5):
        assert submit(client, title=f"Task number {n}").status_code == 201
    response = submit(client, title="One too many")
    assert response.status_code == 429
    assert response.get_json()["error"]["code"] == "rate_limited"
    assert int(response.headers["Retry-After"]) > 0


def test_the_catalog_stops_growing_at_the_cap(app):
    store = app.config["STORE"]
    store._visitor_task_cap = 1
    assert submit(app.test_client()).status_code == 201
    response = submit(app.test_client())
    assert response.status_code == 409
    assert response.get_json()["error"]["code"] == "conflict"


def test_a_battle_on_a_submitted_task_has_no_answers_verdict_or_winner(client):
    task_id = submit(client).get_json()["task"]["id"]
    battle_id = make_battle(client, task_id=task_id, agent_ids=(1, 2, 3, 4))
    state = client.get(f"/api/battles/{battle_id}").get_json()
    assert state["battle"]["unscripted"] is True
    assert state["battle"]["status"] == "finished"
    assert state["battle"]["winner_label"] is None
    for p in state["participants"]:
        assert p["score"] is None and p["final_answer"] is None and p["status"] is None
        assert p["duration_ms"] is None and p["cost_usd"] is None
    events = read_stream(client, battle_id)
    assert [e["type"] for e in events] == ["battle_started", "battle_finished"]
    page = client.get(f"/battle/{battle_id}").get_data(as_text=True)
    assert 'aria-labelledby="unscriptedHeading">' in page  # shown, not hidden
    assert "The demo cannot answer your own task" in page


def test_a_submitted_task_takes_no_vote_and_leaves_the_boards_alone(client):
    before = client.get("/api/leaderboard").get_json()
    task_id = submit(client).get_json()["task"]["id"]
    battle_id = make_battle(client, task_id=task_id, agent_ids=(1, 2))
    lane = client.get(f"/api/battles/{battle_id}").get_json()["participants"][0]["id"]
    resp = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": lane})
    assert resp.status_code == 409
    assert "cannot answer your own task" in resp.get_json()["error"]["message"]
    assert client.get("/api/leaderboard").get_json() == before
    assert client.get("/api/battles/history?status=all").get_json()["total"] == 0


def test_a_saved_vote_on_a_submitted_task_no_longer_counts(tmp_path):
    path = tmp_path / "b.json"
    config = type("Saving", (TestConfig,), {"BATTLES_FILE": str(path)})
    client = create_app(config).test_client()
    before = client.get("/api/leaderboard").get_json()
    task_id = submit(client).get_json()["task"]["id"]
    battle_id = make_battle(client, task_id=task_id, agent_ids=(1, 2))
    saved = json.loads(path.read_text())  # as a file from before this rule may hold one
    vote = {"visitor": "3f9a0c1b7e2d4a65", "participant_id": battle_id * 10 + 1, "at": 1.0}
    next(b for b in saved["battles"] if b["id"] == battle_id)["votes"] = [vote]
    path.write_text(json.dumps(saved))
    restarted = create_app(config).test_client()
    assert restarted.get(f"/api/battles/{battle_id}").status_code == 200
    assert restarted.get("/api/leaderboard").get_json() == before


def test_submitted_tasks_and_their_battles_survive_a_restart(tmp_path):
    config = type("Saving", (TestConfig,), {"BATTLES_FILE": str(tmp_path / "b.json")})
    client = create_app(config).test_client()
    task = submit(client).get_json()["task"]
    battle_id = make_battle(client, task_id=task["id"])
    saved = json.loads((tmp_path / "b.json").read_text())
    assert [t["id"] for t in saved["tasks"]] == [task["id"]]

    restarted = create_app(config).test_client()
    assert restarted.get(f"/api/tasks/{task['id']}").get_json()["task"] == task
    assert restarted.get(f"/api/battles/{battle_id}").status_code == 200
    assert submit(restarted).get_json()["task"]["id"] == task["id"] + 1


GOOD = {"id": 1001, "title": "A title", "prompt": "p" * 20, "category": "math"}


@pytest.mark.parametrize(
    "entry",
    [
        {"id": "x"},
        {**GOOD, "id": 5, "difficulty": "easy"},
        {**GOOD, "category": "file_qa", "difficulty": "easy"},
        {**GOOD, "difficulty": "extreme"},
        {**GOOD, "title": 7, "difficulty": "easy"},
    ],
)
def test_a_bad_saved_task_is_skipped(tmp_path, caplog, entry):
    path = tmp_path / "b.json"
    path.write_text(json.dumps({"version": 1, "next_id": 1, "battles": [], "tasks": [entry]}))
    config = type("Saving", (TestConfig,), {"BATTLES_FILE": str(path)})
    client = create_app(config).test_client()
    assert all(not t.get("submitted") for t in client.get("/api/tasks").get_json()["tasks"])
    assert "Skipping saved task" in caplog.text


# ---------- pages ----------


def test_the_submit_page_has_a_labelled_form(client):
    html = client.get("/tasks/new").get_data(as_text=True)
    for field in ("taskTitle", "taskPrompt", "taskCategory", "taskDifficulty"):
        assert f'<label for="{field}"' in html, field
        assert re.search(rf'id="{field}Error"', html), field
    assert 'value="file_qa"' not in html
    assert "js/task_new.js" in html


def test_the_catalog_page_links_to_the_submit_page(client):
    assert 'href="/tasks/new"' in client.get("/tasks").get_data(as_text=True)


def test_task_new_js_posts_json_and_opens_the_arena_with_the_task(client):
    js = client.get("/static/js/task_new.js").get_data(as_text=True)
    assert '"/api/tasks"' in js and "/arena?task=" in js
    assert ".innerHTML" not in js
