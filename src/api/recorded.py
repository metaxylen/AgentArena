"""Battles that replay recorded real runs (data/recorded_runs.json). No model is called.

Each recorded agent ran each task once, through its vendor's command-line tool, on the date
in the file. Answer, wall-clock time, tokens and cost are the recording's. Only the total time
of a run was measured, so the replay spreads its steps evenly over it. The existing check
decides right or wrong.
"""

import json
import random
import re
import statistics
from pathlib import Path

from src.agents.judge import check

from .services.scoring import score_scripted_runs

# A blind lane must not say who it is, not even when a model introduces itself.
NAMES = re.compile(
    r"claude|anthropic|\bopus\b|\bfable\b|\bgpt\b|gpt-[\d.]+|openai|chatgpt|codex|\bastra\b|"
    r"gemini|google|antigravity|\bneon\b",
    re.IGNORECASE,
)
HIDDEN = "[model name hidden]"


def load_runs(path):
    """{(agent slug, task id): run}; empty without the file."""
    path = Path(path)
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    return {(r["agent_slug"], r["task_id"]): r for r in data["runs"]}


def redact(text):
    return None if text is None else NAMES.sub(HIDDEN, text)


def _visible(step):
    """Left out of the replay (kept in the file): progress notes of one tool and the step that
    only reads the prompt file, because either would name the lane before the vote."""
    return not (step.get("commentary") or step.get("reads_prompt"))


def _outcome(task, run):
    if run["exit_code"] != 0 or not run["answer"]:
        return "error"
    expected = task.get("expected_answer", task["solution"]["answer"])
    return "right" if check(task["check_type"], run["answer"], str(expected)) else "wrong"


def recording_summary(runs, tasks, slug):
    """What the recordings alone say about one agent: tasks solved, median time and cost."""
    by_id = {t["id"]: t for t in tasks}
    mine = [r for (agent, _), r in runs.items() if agent == slug]
    if not mine:
        return {}
    costs = [r["cost_usd"] for r in mine if r["cost_usd"] is not None]
    return {
        "solved": sum(_outcome(by_id[r["task_id"]], r) == "right" for r in mine),
        "recorded_runs": len(mine),
        "median_duration_ms": round(statistics.median(r["wall_seconds"] for r in mine) * 1000),
        "median_cost_usd": round(statistics.median(costs), 6) if costs else None,
    }


def _events(run, label, outcome):
    """One agent's events, the last one at the recorded wall-clock time."""
    wall = round(run["wall_seconds"] * 1000)
    steps = [s for s in run["steps"] if _visible(s)]
    events = []
    number = 0

    def add(type_, at, **payload):
        events.append(
            {"type": type_, "participant_label": label, "duration_ms": int(at), **payload}
        )

    add("agent_started", 0)
    for index, step in enumerate(steps):
        at = wall * (index + 1) / (len(steps) + 1)
        number += 1
        if step["type"] == "model":
            add("model_call", at, step=number, text=redact(step["text"]))
            continue
        arguments = redact(step["arguments"])
        add("tool_call", at, step=number, tool=step["tool"], arguments=arguments)
        add(
            "tool_result",
            at,
            step=number,
            tool=step["tool"],
            ok=step.get("ok", True),
            output=redact(step.get("output", "")),
        )
    if outcome == "error":
        add(
            "agent_error",
            wall,
            error="The recorded run ended without an answer.",
            step=number,
            status="error",
            steps=number,
        )
    else:
        add(
            "agent_finished",
            wall,
            step=number,
            status="done",
            final_answer=redact(run["answer"]),
            steps=number,
            input_tokens=run["input_tokens"],
            output_tokens=run["output_tokens"],
            cost_usd=run["cost_usd"],
        )
    return events, number, wall


def _reason(outcome, task, run):
    took = f"{run['wall_seconds']:.2f}s"
    if outcome == "right":
        return f"Matches the expected answer. The recorded run took {took}."
    if outcome == "wrong":
        reference = str(task["solution"]["answer"]).rstrip(".")
        return f"Incorrect. The answer given does not match the verified result ({reference})."
    return "No answer: the recorded run ended without one."


def build_recorded_battle(battle_id, task, agents, runs, time_scale, seed=None):
    """(participants, events, winner_label), the same shape `build_battle` returns."""
    rng = random.Random(f"{seed or battle_id}:lanes")
    order = list(agents)
    rng.shuffle(order)
    participants = [{"label": "ABCD"[i], "agent": a} for i, a in enumerate(order)]
    timeline, scored = [], []
    for participant in participants:
        label = participant["label"]
        run = runs[(participant["agent"]["slug"], task["id"])]
        outcome = _outcome(task, run)
        events, steps, wall = _events(run, label, outcome)
        timeline.extend(events)
        scored.append(
            {
                "label": label,
                "outcome": outcome,
                "duration_ms": wall,
                "cost_usd": run["cost_usd"],
                "reason": _reason(outcome, task, run),
            }
        )
        participant.update(
            outcome=outcome,
            steps=steps,
            duration_ms=wall,
            cost_usd=run["cost_usd"],
            final_answer=events[-1].get("final_answer"),
        )
    verdicts, winner = score_scripted_runs(task, scored)
    for participant, verdict in zip(participants, verdicts, strict=True):
        participant["score"] = verdict
    end = max(e["duration_ms"] for e in timeline)
    timeline.sort(key=lambda e: e["duration_ms"])
    head = {
        "type": "battle_started",
        "participant_label": None,
        "duration_ms": 0,
        "task_title": task["title"],
        "labels": [p["label"] for p in participants],
        "time_scale": time_scale,
    }
    tail = [
        {"type": "judging_started", "participant_label": None, "duration_ms": end + 300},
        {
            "type": "judge_result",
            "participant_label": None,
            "duration_ms": end + 1100,
            "verdicts": verdicts,
            "winner_label": winner,
        },
        {
            "type": "battle_finished",
            "participant_label": None,
            "duration_ms": end + 1200,
            "status": "finished",
            "winner_label": winner,
        },
    ]
    return participants, [head] + timeline + tail, winner
