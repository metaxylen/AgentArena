"""Real-engine defects found before the final hand-in (T-519): reference answers for visitor
tasks, failed battles, the numeric check and the limits of one agent."""

import time

import pytest

import src.agents.runner as runner_module
from src.agents.base import run_agent
from src.agents.judge import check, expected_answer
from src.agents.models import ScriptedModel
from src.agents.types import Limits, ModelResponse, ToolCall, ToolContext
from src.api import create_app
from src.api.config import TestConfig

AGENT_IDS = [4, 5]


@pytest.fixture()
def real_app():
    return create_app(
        {
            **{k: getattr(TestConfig, k) for k in dir(TestConfig) if k.isupper()},
            "ENGINE": "real",
        }
    )


def run_battle(client, task_id=2, **body):
    created = client.post("/api/battles", json={"task_id": task_id, "agent_ids": AGENT_IDS, **body})
    assert created.status_code == 201
    battle_id = created.get_json()["battle_id"]
    end = time.monotonic() + 10
    while time.monotonic() < end:
        state = client.get(f"/api/battles/{battle_id}").get_json()
        if state["battle"]["status"] in ("finished", "failed"):
            return battle_id, state
        time.sleep(0.05)
    raise AssertionError("the battle did not end")


def break_the_judge(*args, **kwargs):
    raise RuntimeError("judge broke")


def test_a_visitor_task_has_no_reference_answer(real_app):
    store = real_app.config["STORE"]
    fields = {"title": "Capital", "prompt": "What is the capital of France?"}
    task = store.submit_task({**fields, "category": "reasoning", "difficulty": "easy"})
    stored = next(t for t in store._tasks if t["id"] == task["id"])
    assert expected_answer(stored) is None


@pytest.mark.parametrize("mode", ["blind", "side"])
def test_a_failed_battle_takes_no_vote_and_stays_out_of_history(real_app, monkeypatch, mode):
    monkeypatch.setattr(runner_module, "judge_battle", break_the_judge)
    client = real_app.test_client()
    board = client.get("/api/leaderboard").get_json()
    battle_id, state = run_battle(client, mode=mode)
    assert state["battle"]["status"] == "failed"

    vote = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    assert vote.status_code == 409
    for status in ("finished", "pending", "all"):
        history = client.get(f"/api/battles/history?status={status}")
        assert history.status_code == 200
        assert battle_id not in [b["id"] for b in history.get_json()["battles"]]
    card = client.get("/api/agents/4")
    assert card.status_code == 200
    assert battle_id not in [b["id"] for b in card.get_json()["recent_battles"]]
    assert client.get("/api/leaderboard").get_json() == board


def test_a_participant_that_ran_out_of_time_still_gets_a_score(real_app, monkeypatch):
    def slow_guesser(battle, task, label, agent):
        if agent["slug"] == "mock-guesser":
            time.sleep(0.5)
            return None
        return original(battle, task, label, agent)

    original = runner_module.run_participant
    monkeypatch.setattr(runner_module, "run_participant", slow_guesser)
    monkeypatch.setattr(runner_module, "COORDINATOR_GRACE_S", 0.1)
    real_app.config["STORE"].engine_config["AGENT_WALL_TIME_S"] = 0.1
    client = real_app.test_client()
    battle_id, state = run_battle(client, mode="side")
    assert state["battle"]["status"] == "finished"
    assert all(p["score"] is not None for p in state["participants"])
    assert client.get("/api/battles/history").status_code == 200


@pytest.mark.parametrize(
    ("answer", "expected", "result"),
    [
        ("3.4", "3", False),
        ("2.6", "3", False),
        ("3.0", "3", True),
        ("14074.4", "$14,074.", False),
        ("33.2249", "33.22%", True),
        ("33.224", "33.22%.", True),
        ("33.23", "33.22%", False),
    ],
)
def test_numeric_rounds_only_to_decimals_the_reference_has(answer, expected, result):
    assert check("numeric", answer, expected) is result


def reply(text, tokens, calls=()):
    return ModelResponse(text, list(calls), tokens, tokens)


def test_a_final_answer_over_the_token_limit_is_not_done():
    model = ScriptedModel([reply("FINAL ANSWER: 4", 600)])
    result = run_agent(
        model, [], "2+2?", ToolContext(None, 5), Limits(max_tokens=1000), lambda *a: None
    )
    assert result.status == "limit" and result.final_answer is None
    assert "1000-token" in result.error


@pytest.mark.parametrize("calls", [(), (ToolCall("c1", "calculator", {}),)])
def test_a_model_call_past_the_time_limit_is_not_done(calls):
    now = [0.0]
    events = []

    class Slow:
        def complete(self, messages, tools):
            now[0] += 2
            return reply("FINAL ANSWER: 4", 1, calls)

    result = run_agent(
        Slow(),
        [],
        "2+2?",
        ToolContext(None, 5),
        Limits(max_seconds=1),
        lambda kind, payload: events.append(kind),
        clock=lambda: now[0],
    )
    assert result.status == "limit" and result.final_answer is None
    assert events == ["model_call"]  # no tool runs after the time is up


@pytest.mark.parametrize("path", ["/api/auth/register", "/api/auth/login"])
def test_an_unpaired_surrogate_in_the_password_is_refused(real_app, path):
    client = real_app.test_client()
    token = client.get("/api/auth/me").get_json()["csrf_token"]
    body = {"username": "ada_l", "password": "\ud800" * 8}
    response = client.post(path, json=body, headers={"X-CSRFToken": token})
    assert response.status_code == 400


@pytest.mark.parametrize("field", ["title", "prompt"])
def test_an_unpaired_surrogate_in_a_task_is_refused(real_app, field):
    client = real_app.test_client()
    body = {
        "title": "A fine title",
        "prompt": "What is the capital of France?",
        "category": "reasoning",
        "difficulty": "easy",
    }
    body[field] = "\ud800" + body[field]
    assert client.post("/api/tasks", json=body).status_code == 400
