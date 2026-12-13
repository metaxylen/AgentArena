"""The scripted battle generator (T-418): four endings, three error kinds, varied phrasing.

Seam: `build_battle` with the real seed tasks and agents, no app. Catches a missing ending,
an agent stream that breaks docs/contracts.md (one terminal event, step numbering), and
lost determinism; does not check the frontend that renders the events.
"""

import itertools
import json
from collections import Counter
from pathlib import Path

import pytest

from src.api.demo_battles import ERROR_MESSAGES, MAX_STEPS, build_battle

DATA = Path(__file__).resolve().parents[1] / "data"
TASKS = json.loads((DATA / "tasks.json").read_text(encoding="utf-8"))
AGENTS = [a for a in json.loads((DATA / "agents.json").read_text(encoding="utf-8")) if a["enabled"]]
COMBOS = [list(c) for n in (2, 3, 4) for c in itertools.combinations(AGENTS, n)]
TERMINAL = {"agent_finished", "agent_error"}


def battle(battle_id):
    task = TASKS[battle_id % len(TASKS)]
    return task, build_battle(battle_id, task, COMBOS[battle_id * 7 % len(COMBOS)], 0)


@pytest.fixture(scope="module")
def battles():
    return [battle(i) for i in range(1, 201)]


def lanes(events):
    by_label = {}
    for event in events:
        if event["participant_label"] is not None:
            by_label.setdefault(event["participant_label"], []).append(event)
    return by_label


def test_200_battles_contain_every_ending(battles):
    endings = Counter(p["outcome"] for _task, (parts, _e, _w) in battles for p in parts)
    assert {"right", "wrong", "error", "limit"} <= set(endings), endings


def test_200_battles_contain_every_error_kind(battles):
    errors = Counter(
        e["error"]
        for _task, (_p, events, _w) in battles
        for e in events
        if e["type"] == "agent_error"
    )
    assert set(errors) == set(ERROR_MESSAGES.values()), errors


def test_every_lane_follows_the_contract(battles):
    for _task, (parts, events, _winner) in battles:
        assert events[0]["type"] == "battle_started" and events[-1]["type"] == "battle_finished"
        for participant in parts:
            lane = lanes(events)[participant["label"]]
            assert lane[0]["type"] == "agent_started"
            terminal = [e for e in lane if e["type"] in TERMINAL]
            assert len(terminal) == 1 and lane[-1] is terminal[0]  # exactly one, and last
            # steps count from 1: every model_call and tool_call takes the next number
            acting = [e for e in lane if e["type"] in ("model_call", "tool_call")]
            assert [e["step"] for e in acting] == list(range(1, len(acting) + 1))
            assert len(acting) <= MAX_STEPS
            for call, result in zip(lane, lane[1:], strict=False):
                if result["type"] == "tool_result":
                    assert call["type"] == "tool_call" and call["step"] == result["step"]
            clocks = [e["duration_ms"] for e in lane]
            assert clocks == sorted(clocks)
            end = terminal[0]
            if participant["outcome"] == "limit":
                assert end["type"] == "agent_finished" and end["status"] == "limit"
                assert end["final_answer"] is None and end["steps"] == MAX_STEPS
            elif participant["outcome"] == "error":
                assert end["type"] == "agent_error" and end["status"] == "error"
            else:
                assert end["type"] == "agent_finished" and end["status"] == "done"
                assert end["final_answer"] and end["steps"] == len(acting)


def test_a_limit_ending_scores_zero_with_its_own_reason(battles):
    limited = [p for _task, (parts, _e, _w) in battles for p in parts if p["outcome"] == "limit"]
    assert limited
    for participant in limited:
        assert participant["score"]["final_score"] == 0.0
        assert participant["score"]["judge_score"] == 0
        assert participant["score"]["reason"] == (
            f"Stopped at the {MAX_STEPS}-step limit without a final answer."
        )
        assert participant["final_answer"] is None


def test_the_same_battle_id_gives_the_same_battle():
    for battle_id in (1, 17, 123):
        assert battle(battle_id) == battle(battle_id)


def opening(battle_id, task, agents):
    """The first model call of the mock-solver lane: its plan, opener included."""
    parts, events, _winner = build_battle(battle_id, task, agents, 0)
    label = next(p["label"] for p in parts if p["agent"]["slug"] == "mock-solver")
    return next(e["text"] for e in lanes(events)[label] if e["type"] == "model_call")


def test_two_battles_on_one_task_read_differently():
    task = next(t for t in TASKS if t["category"] == "math")
    solver = next(a for a in AGENTS if a["slug"] == "mock-solver")  # always uses its tools
    agents = [solver, next(a for a in AGENTS if a["slug"] != "mock-solver")]
    openings = {opening(i, task, agents) for i in range(1, 30)}
    assert len(openings) >= 2
    assert all(text.endswith(task["solution"]["plan"]) for text in openings)
