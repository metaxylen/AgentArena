"""Visitors submit their own tasks (S-03): judge-only, no expected answer, no tools, no files.

A submitted task joins the catalog for everyone, can be raced in the arena like any other, and
is scored by the judge alone (`check_passed` is null).
"""

import json
import re

import pytest

from src.api import create_app
from src.api.config import TestConfig
from src.api.demo_battles import build_battle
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


def test_a_battle_on_a_submitted_task_is_judged_without_a_check(client):
    task_id = submit(client).get_json()["task"]["id"]
    battle_id = make_battle(client, task_id=task_id, agent_ids=(1, 2, 3, 4))
    events = read_stream(client, battle_id)
    assert not [e for e in events if e["type"] in ("tool_call", "tool_result")]
    verdicts = next(e for e in events if e["type"] == "judge_result")["data"]["verdicts"]
    assert all(v["check_passed"] is None for v in verdicts)
    assert all(0 <= v["judge_score"] <= 10 for v in verdicts)


def test_every_run_on_a_submitted_task_ends_once(app):
    """No tools means no tool step: every ending (answer, wrong, error, step limit) still works."""
    store = app.config["STORE"]
    task = store._find(store._tasks, submit(app.test_client()).get_json()["task"]["id"])
    agents = store._agents[:4]
    endings = set()
    for battle_id in range(1, 120):
        participants, events, _ = build_battle(battle_id, task, agents, 0)
        for p in participants:
            mine = [e for e in events if e["participant_label"] == p["label"]]
            ends = [e for e in mine if e["type"] in ("agent_finished", "agent_error")]
            assert len(ends) == 1 and ends[0] is mine[-1]
            assert all(e["type"] not in ("tool_call", "tool_result") for e in mine)
            endings.add(p["outcome"])
    assert endings == {"right", "wrong", "error", "limit"}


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


def test_a_visitor_task_run_reads_naturally(client):
    """R-05: no "Scripted demo answer:" label, no "compute it" or "the output" lines for a prompt
    that has no tools and nothing to compute."""
    task_id = submit(client).get_json()["task"]["id"]
    texts, answers = [], []
    for _ in range(6):  # six battles, so every opener and wrap-up has a chance to show
        events = read_stream(client, make_battle(client, task_id=task_id, agent_ids=(1, 2, 3, 4)))
        texts += [e["data"].get("text", "") for e in events if e["type"] == "model_call"]
        answers += [e["data"]["final_answer"] for e in events if e["type"] == "agent_finished"]
    assert any(answers)
    for answer in answers:
        if answer:
            assert answer.startswith("This is a demo, so no model wrote this answer. ")
    joined = " ".join(texts + [a or "" for a in answers])
    for stale in ("Scripted demo answer", "compute", "the output", "expected"):
        assert stale not in joined
