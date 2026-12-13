"""Battle runner (T-301): a real start_battle with mock agents on a small in-memory store."""

import json
import threading
import time
from pathlib import Path

import pytest

from src.agents import runner
from src.agents.models import ScriptedModel
from src.agents.types import EVENT_FIELDS, ModelResponse

DATA = Path(__file__).resolve().parents[1] / "data"
TASKS = {t["slug"]: t for t in json.loads((DATA / "tasks.json").read_text(encoding="utf-8"))}
AGENTS = {a["slug"]: a for a in json.loads((DATA / "agents.json").read_text(encoding="utf-8"))}
MOCK = {"AGENTARENA_MODE": "mock", "TOOL_TIMEOUT_S": 5, "AGENT_WALL_TIME_S": 20}


class FakeStore:
    """The store interface of runner.py, kept in memory."""

    def __init__(self, task, agent_slugs, config=None):
        self.engine_config = MOCK if config is None else config
        self.task = task
        self.participants = {
            label: {"label": label, "agent": AGENTS[slug], "status": "queued"}
            for label, slug in zip("ABCD", agent_slugs, strict=False)
        }
        self.events, self.statuses = [], []
        self.lock = threading.Lock()

    def runner_view(self, battle_id):
        return {"task": self.task, "participants": list(self.participants.values())}

    def append_event(self, battle_id, kind, payload):
        with self.lock:
            self.events.append((kind, payload))

    def update_participant(self, battle_id, label, fields):
        with self.lock:
            self.participants[label].update(fields)

    def set_battle_status(self, battle_id, status, winner_label=None):
        self.statuses.append(status)
        self.winner = winner_label

    def agent_by_slug(self, slug):
        return AGENTS.get(slug)

    def wait_done(self, timeout=15):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if self.statuses and self.statuses[-1] in ("finished", "failed"):
                time.sleep(0.05)
                return
            time.sleep(0.02)
        raise AssertionError(f"battle did not finish: {self.statuses}")


def kinds(store, label=None):
    return [k for k, p in store.events if label is None or p.get("participant_label") == label]


def test_a_mock_battle_runs_from_start_to_finish():
    store = FakeStore(TASKS["math-prime-sum"], ["mock-solver", "mock-guesser"])
    assert runner.start_battle(1, store) is None
    store.wait_done()
    assert store.statuses == ["running", "judging", "finished"]
    assert kinds(store)[0] == "battle_started"
    assert kinds(store)[-3:] == ["judging_started", "judge_result", "battle_finished"]
    assert store.events[0][1]["labels"] == ["A", "B"]
    assert store.events[0][1]["task_title"] == TASKS["math-prime-sum"]["title"]
    assert kinds(store, "A") == [
        "agent_started",
        "model_call",
        "tool_call",
        "tool_result",
        "model_call",
        "agent_finished",
    ]
    assert kinds(store, "B") == ["agent_started", "model_call", "agent_finished"]
    for kind, payload in store.events:
        assert set(EVENT_FIELDS[kind]) <= set(payload), kind
    solver = store.participants["A"]
    assert solver["status"] == "done" and solver["final_answer"] == "277144"
    assert solver["steps"] == 2 and solver["input_tokens"] > 0 and solver["duration_ms"] >= 0
    assert solver["cost_usd"] == 0.0 and solver["error"] is None
    # judging (T-403): the solver is right, the guesser's scripted answer is wrong
    judged = store.events[-2][1]
    assert judged["winner_label"] == "A" and store.winner == "A"
    assert [(v["label"], v["check_passed"], v["final_score"]) for v in judged["verdicts"]] == [
        ("A", True, 100.0),
        ("B", False, 0.0),
    ]
    assert store.events[-1][1]["winner_label"] == "A"
    assert solver["score"]["final_score"] == 100.0 and solver["score"]["judge_score"] == 8.0
    assert store.participants["B"]["score"]["correctness"] == 0.0
    tool_output = next(p for k, p in store.events if k == "tool_result")
    assert tool_output["ok"] and tool_output["output"].strip() == "277144"  # the real sandbox ran


def test_a_missing_key_is_an_agent_error_and_the_battle_still_finishes():
    config = {**MOCK, "AGENTARENA_MODE": "live"}
    store = FakeStore(TASKS["math-prime-sum"], ["gemini-flash", "mock-guesser"], config)
    runner.start_battle(2, store)
    store.wait_done()
    assert kinds(store, "A") == ["agent_started", "agent_error"]
    assert "GEMINI_API_KEY" in store.participants["A"]["error"]
    assert store.participants["A"]["status"] == "error"
    assert store.participants["B"]["status"] == "done"
    assert store.statuses[-1] == "finished"
    assert store.participants["A"]["score"]["final_score"] == 0.0


def test_a_crashing_job_becomes_an_agent_error():
    task = {k: v for k, v in TASKS["math-prime-sum"].items() if k != "prompt"}
    store = FakeStore(task, ["mock-solver", "mock-guesser"])
    runner.start_battle(3, store)
    store.wait_done()
    assert kinds(store).count("agent_error") == 2
    assert "KeyError" in store.participants["A"]["error"]


def test_a_model_error_is_reported_once(monkeypatch):
    monkeypatch.setattr(runner, "build_model", lambda *a, **k: ScriptedModel([]))
    store = FakeStore(TASKS["math-prime-sum"], ["mock-solver", "mock-guesser"])
    runner.start_battle(4, store)
    store.wait_done()
    assert kinds(store, "A") == ["agent_started", "agent_error"]
    assert store.participants["A"]["status"] == "error"


def test_the_coordinator_gives_up_on_a_stuck_agent(monkeypatch):
    release = threading.Event()
    real_run = runner.run_agent

    def stuck(model, *args, **kwargs):
        if model.style == "guesser":
            release.wait(5)
        return real_run(model, *args, **kwargs)

    monkeypatch.setattr(runner, "run_agent", stuck)
    monkeypatch.setattr(runner, "COORDINATOR_GRACE_S", 0)
    store = FakeStore(
        TASKS["math-prime-sum"], ["mock-solver", "mock-guesser"], {**MOCK, "AGENT_WALL_TIME_S": 0.5}
    )
    runner.start_battle(5, store)
    store.wait_done()
    assert "did not finish within 0.5 s" in store.participants["B"]["error"]
    count = len(store.events)
    release.set()
    time.sleep(0.3)
    assert len(store.events) == count  # the late agent's events are dropped
    assert store.participants["B"]["status"] == "error"  # and its result too
    assert kinds(store)[-1] == "battle_finished"


def test_a_failing_finish_marks_the_battle_failed(monkeypatch):
    def boom(battle):
        raise RuntimeError("store is gone")

    monkeypatch.setattr(runner, "finish_battle", boom)
    store = FakeStore(TASKS["math-prime-sum"], ["mock-guesser", "mock-guesser"])
    runner.start_battle(6, store)
    store.wait_done()
    assert store.statuses[-1] == "failed"
    assert store.events[-1] == (
        "battle_finished",
        {"participant_label": None, "status": "failed", "winner_label": None},
    )


def test_task_files_dir(tmp_path):
    (tmp_path / "task_files" / "t1").mkdir(parents=True)
    config = {"DATA_DIR": tmp_path}
    assert runner.task_files_dir({"slug": "t1"}, config) == tmp_path / "task_files" / "t1"
    assert runner.task_files_dir({"slug": "t2"}, config) is None
    assert runner.task_files_dir({}, config) is None


@pytest.mark.parametrize(
    ("key", "attr"), [("MAX_STEPS", "max_steps"), ("MAX_TOKENS_PER_AGENT", "max_tokens")]
)
def test_limits_from_config(key, attr):
    assert getattr(runner.limits_from({key: 3}), attr) == 3
    assert runner.limits_from({}).max_seconds == 90


def test_judge_model_choice(monkeypatch):
    def battle(config):
        return runner._Battle(9, FakeStore(TASKS["math-prime-sum"], ["mock-solver"], config))

    assert runner.judge_model(battle(MOCK)) is None
    live = {**MOCK, "AGENTARENA_MODE": "live", "JUDGE_AGENT_SLUG": "gemini-flash"}
    assert runner.judge_model(battle(live)) is None  # no GEMINI_API_KEY: offline judge
    assert runner.judge_model(battle({**live, "JUDGE_AGENT_SLUG": "nobody"})) is None
    assert runner.judge_model(battle({**live, "JUDGE_AGENT_SLUG": "mock-solver"})) is None
    built = runner.judge_model(battle({**live, "GEMINI_API_KEY": "k"}))
    assert built.name == "gemini:gemini-2.5-flash"


def test_a_live_judge_scores_the_battle(monkeypatch):
    verdicts = {
        "verdicts": [
            {"label": "A", "score": 9, "reason": "exact"},
            {"label": "B", "score": 1, "reason": "wrong"},
        ]
    }
    judge = ScriptedModel([ModelResponse(json.dumps(verdicts), [], 1, 1)])
    monkeypatch.setattr(runner, "judge_model", lambda battle: judge)
    store = FakeStore(TASKS["math-prime-sum"], ["mock-solver", "mock-guesser"])
    runner.start_battle(10, store)
    store.wait_done()
    reasons = [v["reason"] for v in store.events[-2][1]["verdicts"]]
    assert reasons == ["exact", "wrong"] and store.participants["A"]["score"]["judge_score"] == 9
