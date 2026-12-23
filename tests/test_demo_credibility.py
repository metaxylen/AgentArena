"""The scripted demo must not contradict itself on screen, and must say that it is scripted."""

import json
import shutil
import subprocess
import threading
from pathlib import Path

import pytest

from src.agents import runner
from src.agents.judge import check, expected_answer
from src.api import create_app
from src.api.config import TestConfig
from src.api.demo_store import DemoStore
from tests.demo_helpers import make_battle, read_stream
from tests.test_runner import MOCK, TASKS, FakeStore

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / "src" / "frontend" / "static" / "js"


def _store(path=None, **kwargs):
    store = DemoStore(ROOT / "data", 0, battles_file=path, **kwargs)
    if path:
        store.load()
    return store


# ---------- the scripted judge ----------


def test_answer_check_score_reason_and_winner_agree_in_many_battles():
    store = _store()
    agents = [a["id"] for a in store._agents if a["enabled"] and not a.get("recorded")]
    for number in range(len(store._tasks) * 12):
        task = store._tasks[number % len(store._tasks)]
        picked = [agents[(number + k) % len(agents)] for k in range(4)]
        battle = store._battles[store.create_battle(task["id"], picked)]
        solution, verdicts = task["solution"], {}
        for p in battle["participants"]:
            score, answer = p["score"], p["final_answer"]
            right = answer == solution["answer"]
            assert answer in (None, solution["answer"], solution["wrong"])
            if task["check_type"] == "judge_only":
                assert score["check_passed"] is None
                assert score["judge_score"] == (10 if right else 0)
            else:
                assert score["check_passed"] is right
                assert check(task["check_type"], answer, expected_answer(task)) is right
            assert (score["final_score"] >= 70) if right else (score["final_score"] == 0)
            reason = score["reason"]
            assert reason.startswith(("Matches", "Correct")) is right
            assert reason.startswith("Incorrect") is (answer is not None and not right)
            first = next(
                e
                for e in battle["events"]
                if e["type"] == "model_call" and e["participant_label"] == p["label"]
            )
            # a guess argues for the wrong answer, so it never ends in the right one
            assert not (right and first["text"] == solution["guess"])
            verdicts[p["label"]] = score["final_score"]
        ranked = sorted(verdicts.values(), reverse=True)
        winner = battle["winner_label"]
        if ranked[0] - ranked[1] <= 0.5:
            assert winner is None
        else:
            assert verdicts[winner] == ranked[0]


# ---------- what is on screen ----------


@pytest.mark.parametrize("engine, shown", [("demo", True), ("real", False)])
def test_battle_and_replay_say_that_the_demo_is_scripted(engine, shown):
    config = type("Engine", (TestConfig,), {"ENGINE": engine, "BATTLE_RUNNER": lambda *a: None})
    client = create_app(config).test_client()
    battle_id = make_battle(client)
    for url in (f"/battle/{battle_id}", f"/battle/{battle_id}/replay"):
        assert ("Scripted demo" in client.get(url).get_data(as_text=True)) is shown


@pytest.mark.parametrize(("engine", "shown"), [("demo", True), ("real", False)])
def test_screens_that_rank_real_model_names_say_that_the_demo_is_scripted(engine, shown):
    config = type("Engine", (TestConfig,), {"ENGINE": engine, "BATTLE_RUNNER": lambda *a: None})
    client = create_app(config).test_client()
    for url in ("/", "/leaderboard", "/agents/1", "/compare", "/tv"):
        html = client.get(url).get_data(as_text=True)
        assert ("scripted demo" in html.lower()) is shown, url


@pytest.mark.parametrize(("engine", "shown"), [("demo", True), ("real", False)])
def test_arena_tv_keeps_the_notice_outside_every_scene(engine, shown):
    """A scene is on screen a quarter of the time, so the notice sits in the corner bug."""
    config = type("Engine", (TestConfig,), {"ENGINE": engine, "BATTLE_RUNNER": lambda *a: None})
    html = create_app(config).test_client().get("/tv").get_data(as_text=True)
    bug = html[html.index('<div class="tv-bug"') : html.index('<ol id="tvRail"')]
    assert ("Scripted demo" in bug) is shown


def test_a_battle_on_a_visitor_task_is_not_counted_as_run():
    store = _store()
    before = store.stats()["battles"]
    task = store.submit_task(
        {"title": "Mine", "prompt": "Say hello.", "category": "math", "difficulty": "easy"}
    )
    store.create_battle(task["id"], [1, 2])
    assert store.stats()["battles"] == before
    store.create_battle(1, [1, 2])
    assert store.stats()["battles"] == before + 1


def test_compare_has_a_notice_to_include(app):
    with app.test_request_context():
        from flask import render_template

        assert "Scripted demo" in render_template("_demo_note_results.html")


@pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")
def test_quick_battle_draws_no_mock_agent_and_only_checked_tasks():
    source = (JS / "home.js").read_text(encoding="utf-8")
    start = source.index("function pickQuickBattle")
    function = source[start : source.index("\n  }\n", start) + 4]
    client = create_app(TestConfig).test_client()
    tasks = client.get("/api/tasks").get_json()["tasks"]
    agents = client.get("/api/agents").get_json()["agents"]
    # through main.js's own adapters: the page never sees the raw API shape
    main = (JS / "main.js").read_text(encoding="utf-8")
    adapters = main[main.index("  var CATEGORY_LABELS") : main.index("  function toRow(")]
    script = (
        f"{adapters}\n{function}\n"
        f"var tasks = {json.dumps(tasks)}.map(toTask), agents = {json.dumps(agents)}.map(toAgent);"
        "var picks = [];"
        "for (var i = 0; i < 40; i++) picks.push(pickQuickBattle(tasks, agents, []));"
        "console.log(JSON.stringify(picks.map(function (p) {"
        "return [p.task.id, p.agents.map(function (a) { return a.id; })]; })));"
    )
    out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True)
    checked = {t["id"] for t in tasks if t["check_type"] != "judge_only"}
    mocks = {a["id"] for a in agents if a["provider"] == "mock"}
    for task_id, ids in json.loads(out.stdout):
        assert task_id in checked
        assert len(ids) == 4 and not mocks & set(ids)


def test_the_arena_starts_without_a_mock_agent():
    source = (JS / "arena.js").read_text(encoding="utf-8")
    line = next(row for row in source.splitlines() if "var DEFAULT_SLUGS" in row)
    assert "mock" not in line


# ---------- a reload joins the race ----------


def test_a_resumed_stream_continues_the_race_and_a_new_one_restarts_it():
    store = _store()
    store.time_scale = 2.0
    now = [100.0]
    store._clock = lambda: now[0]
    battle_id = store.create_battle(1, [1, 2])
    assert store.battle(battle_id)["battle"]["race"] is None
    assert store.start_race(battle_id, 2.0) == (0, 2.0)
    now[0] += 3  # 3 s at 2x of a 2.0 time scale is 3000 ms of agent time
    assert store.battle(battle_id)["battle"]["race"] == {"elapsed_ms": 3000, "speed": 2.0}
    assert store.start_race(battle_id, 1.0, resume=True) == (3000, 2.0)
    assert store.start_race(battle_id, 1.0) == (0, 1.0)  # "Watch again"
    store.mark_finished(battle_id)
    assert store.battle(battle_id)["battle"]["race"] is None


def test_a_resumed_stream_still_sends_every_event(client):
    battle_id = make_battle(client)
    first = client.get(f"/api/battles/{battle_id}/stream?resume=1").get_data(as_text=True)
    assert first.count("event: battle_finished") == 1
    assert first == client.get(f"/api/battles/{battle_id}/stream").get_data(as_text=True)


def test_a_resume_that_arrives_after_the_verdict_does_not_run_the_race_again(monkeypatch):
    """A reload just before the verdict: the page asks to resume a race that is over by then."""
    config = type("Paced", (TestConfig,), {"STREAM_TIME_SCALE": 1.0})
    app = create_app(config)
    client, store = app.test_client(), app.config["STORE"]
    battle_id = make_battle(client)
    events = store.events(battle_id)
    store.start_race(battle_id, 1.0)
    store.mark_finished(battle_id)
    waits = []
    monkeypatch.setattr("time.sleep", waits.append)
    sent = read_stream(client, battle_id, query="?resume=1")
    assert not waits
    assert len(sent) == len(events)
    assert sent[0]["data"]["elapsed_ms"] == events[-1]["duration_ms"]
    assert "elapsed_ms" not in read_stream(client, battle_id)[0]["data"]  # "Watch again"
    assert waits


# ---------- saved battles ----------


@pytest.fixture
def saved(tmp_path, monkeypatch):
    # a fixed seed whose lanes differ from the order the public ids give, so losing it shows
    monkeypatch.setattr("secrets.token_hex", lambda n: "1" * 32)
    path = tmp_path / "battles.json"
    store = _store(path)
    battle_id = store.create_battle(1, [1, 2, 3, 4], "v1")
    store.mark_finished(battle_id)
    store.vote(battle_id, battle_id * 10 + 1, "v1")
    store.vote(battle_id, battle_id * 10 + 2, "v2")
    return path


DAMAGE = {
    "second vote is bad": lambda e: e["votes"][1].update(participant_id=999),
    "seed removed": lambda e: e.pop("seed"),
    "seed null": lambda e: e.update(seed=None),
    "seed empty": lambda e: e.update(seed=""),
    "seed not hex": lambda e: e.update(seed="z" * 32),
    "another seed": lambda e: e.update(seed="0" * 32),
}


@pytest.mark.parametrize("damage", DAMAGE.values(), ids=DAMAGE.keys())
def test_a_damaged_battle_is_left_out_with_all_its_votes(saved, damage):
    data = json.loads(saved.read_text())
    entry = next(b for b in data["battles"] if b["votes"] and len(b["votes"]) == 2)
    damage(entry)
    saved.write_text(json.dumps(data))
    store = _store(saved)
    assert entry["id"] not in store._battles
    assert store._rows == _store()._rows  # not one of its votes was counted
    assert store.latest("v1") == []


def test_the_saved_lanes_hold_and_a_seedless_file_from_before_still_loads(saved):
    data = json.loads(saved.read_text())
    entry = data["battles"][0]
    store = _store(saved)
    lanes = [p["agent"]["id"] for p in store._battles[entry["id"]]["participants"]]
    assert lanes == entry["lanes"] != [3, 4, 1, 2]
    # saved before seeds and lanes: the order the public ids give, frozen here
    del entry["seed"], entry["lanes"]
    saved.write_text(json.dumps(data))
    old = _store(saved)._battles[entry["id"]]
    assert [p["agent"]["id"] for p in old["participants"]] == [3, 4, 1, 2]


def test_the_lane_order_follows_the_secret_seed_alone(monkeypatch):
    orders = set()
    for number in range(8):
        monkeypatch.setattr("secrets.token_hex", lambda n, number=number: f"{number:032x}")
        store = _store()
        battle = store._battles[store.create_battle(1, [1, 2, 3, 4])]
        orders.add(tuple(p["agent"]["id"] for p in battle["participants"]))
    assert len(orders) > 1


# ---------- the real runner ----------


def test_a_late_agent_cannot_overwrite_its_timeout_while_the_judge_works(monkeypatch):
    release, returned = threading.Event(), threading.Event()
    real_run, real_judge, real_participant = (
        runner.run_agent,
        runner.judge_battle,
        runner.run_participant,
    )

    def stuck(model, *args, **kwargs):
        if model.style == "guesser":
            release.wait(5)
        return real_run(model, *args, **kwargs)

    def participant(*args):
        try:
            return real_participant(*args)
        finally:
            if args[2] == "B":
                returned.set()

    def judge(*args):
        release.set()  # the late worker finishes now, before the battle closes
        assert returned.wait(5)
        return real_judge(*args)

    monkeypatch.setattr(runner, "run_agent", stuck)
    monkeypatch.setattr(runner, "run_participant", participant)
    monkeypatch.setattr(runner, "judge_battle", judge)
    monkeypatch.setattr(runner, "COORDINATOR_GRACE_S", 0)
    config = {**MOCK, "AGENT_WALL_TIME_S": 0.5}
    store = FakeStore(TASKS["math-prime-sum"], ["mock-solver", "mock-guesser"], config)
    runner.start_battle(9, store)
    store.wait_done()
    assert store.participants["B"]["status"] == "error"
    late = [k for k, p in store.events if p.get("participant_label") == "B"]
    assert late == ["agent_started", "agent_error"]


def test_the_scripted_stream_of_a_checked_task_names_a_winner_or_nobody(client):
    events = read_stream(client, make_battle(client, task_id=2))
    result = next(e["data"] for e in events if e["type"] == "judge_result")
    best = max(v["final_score"] for v in result["verdicts"])
    assert best > 0 or result["winner_label"] is None
