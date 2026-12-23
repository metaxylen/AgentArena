"""Recorded real runs (T-519): the data file, the replay and what a blind lane may show."""

import json
from pathlib import Path

import pytest

from src.agents.judge import check
from src.api.demo_store import DemoStore, DemoStoreError
from src.api.recorded import NAMES

DATA = Path(__file__).resolve().parent.parent / "data"
RUNS = json.loads((DATA / "recorded_runs.json").read_text(encoding="utf-8"))["runs"]
TASKS = {t["id"]: t for t in json.loads((DATA / "tasks.json").read_text(encoding="utf-8"))}
SLUGS = {"claude-fable", "claude-opus", "gpt-astra", "gemini-neon"}


def _store():
    return DemoStore(DATA, 0)


def _recorded(store):
    return [a["id"] for a in store.agents() if a.get("recorded")]


def test_every_agent_ran_every_recorded_task_once():
    pairs = [(r["agent_slug"], r["task_id"]) for r in RUNS]
    assert len(pairs) == len(set(pairs)) == len(SLUGS) * len({t for _, t in pairs})
    for run in RUNS:
        assert run["model"] and run["tool"] and run["started_at"].startswith("2026-12-23")
        assert run["wall_seconds"] > 0
        assert run["answer"] is None or run["answer"].split()[-1] in run["raw_text"]


def test_a_battle_replays_the_recording_and_the_check_decides():
    store = _store()
    agents = _recorded(store)
    by_run = {(r["agent_slug"], r["task_id"]): r for r in RUNS}
    for task_id in sorted({r["task_id"] for r in RUNS}):
        battle = store._battles[store.create_battle(task_id, agents)]
        task = TASKS[task_id]
        for p in battle["participants"]:
            run = by_run[(p["agent"]["slug"], task_id)]
            assert p["duration_ms"] == round(run["wall_seconds"] * 1000)
            assert p["cost_usd"] == run["cost_usd"]
            expected = str(task["solution"]["answer"])
            assert p["score"]["check_passed"] is check(task["check_type"], run["answer"], expected)


def test_no_name_is_readable_before_the_vote():
    store = _store()
    agents = _recorded(store)
    for task_id in sorted({r["task_id"] for r in RUNS}):
        battle_id = store.create_battle(task_id, agents)
        state = store.battle(battle_id)
        assert state["battle"]["recorded"] is True
        assert all(p["display_name"] is None for p in state["participants"])
        shown = json.dumps([state["participants"], store.events(battle_id)])
        assert not NAMES.search(shown.replace("[model name hidden]", ""))


def test_recorded_and_scripted_agents_do_not_share_a_battle():
    store = _store()
    with pytest.raises(DemoStoreError, match="only each other"):
        store.create_battle(1, [1, _recorded(store)[0]])
    with pytest.raises(DemoStoreError, match="no recorded run"):
        store.create_battle(13, _recorded(store))


def test_new_agents_start_unrated_and_their_votes_move_no_seeded_figure():
    store = _store()
    rows = store.leaderboard()
    new = [r for r in rows if r.get("recorded")]
    assert rows[-4:] == new and {r["slug"] for r in new} == SLUGS
    for row in new:
        assert (row["elo"], row["battles"]) == (1000, 0)
        assert row["avg_score"] is None and row["avg_cost_usd"] is None
    seeded = [r for r in rows if not r.get("recorded")]
    battle_id = store.create_battle(1, _recorded(store))
    store.mark_finished(battle_id)
    store.vote(battle_id, battle_id * 10 + 1, "visitor")
    after = store.leaderboard()
    assert [r for r in after if not r.get("recorded")] == seeded
    assert all(r["battles"] == 1 for r in after if r.get("recorded"))


def test_the_pages_call_it_recorded_and_not_scripted(client):
    store = client.application.config["STORE"]
    battle_id = store.create_battle(1, _recorded(store))
    page = client.get(f"/battle/{battle_id}").get_data(as_text=True)
    assert "Recorded real runs" in page and "Scripted demo" not in page


def test_spacing_around_commas_never_decides():
    assert check("exact", "B, D, A, C", "B,D,A,C") is True
    assert check("regex", "B , A", "B,A") is True
    assert check("contains", "North, South", "north,south") is True
    assert check("exact", "B,D,C,A", "B,D,A,C") is False
    for task in TASKS.values():
        solution = task.get("solution", {})
        if task["check_type"] != "judge_only" and "wrong" in solution:
            expected = str(solution["answer"])
            assert check(task["check_type"], solution["wrong"], expected) is False


def test_a_long_recording_replays_faster_and_keeps_its_times():
    store = DemoStore(DATA, 2.2)
    battle_id = store.create_battle(1, _recorded(store))
    slowest = max(p["duration_ms"] for p in store.battle(battle_id)["participants"])
    assert slowest > 15_000
    assert slowest * store.pace(battle_id) == pytest.approx(13_000)


def test_the_published_recordings_hold_nothing_from_the_machine_they_were_made_on():
    text = (DATA / "recorded_runs.json").read_text(encoding="utf-8").lower()
    for private in ("skill.md", "orchestration", "subagent", "/users/", "~/.", "@gmail"):
        assert private not in text


def test_under_ten_votes_a_recorded_agent_is_shown_but_not_ranked(client):
    rows = [r for r in client.get("/api/leaderboard").get_json()["rows"] if r.get("unranked")]
    assert {r["slug"] for r in rows} == SLUGS
    assert all(r["rank_low"] is None and r["recorded_runs"] == 11 for r in rows)
    history = client.get("/api/leaderboard/history").get_json()["agents"]
    assert not SLUGS & {a["slug"] for a in history}
    page = client.get("/leaderboard").get_data(as_text=True)
    assert "not rated yet" in page and "solved 11 of 11" in page
