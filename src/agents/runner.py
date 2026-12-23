"""Battle runner (T-301): one thread per participant, a coordinator that closes the battle.

`start_battle(battle_id, store)` returns at once. The store is anything with these methods
(the demo store gets them in T-303; tests use a small fake):

- `runner_view(battle_id)` -> `{"task": dict, "participants": [{"label", "agent"}, ...]}`
- `append_event(battle_id, type, payload)`
- `update_participant(battle_id, label, fields)`
- `set_battle_status(battle_id, status, winner_label=None)`
- `agent_by_slug(slug)` -> the profile of `data/agents.json`, or None (finds the judge)
- `engine_config`: a mapping with the settings of `src/api/config.py` (mode, keys, limits)
"""

from __future__ import annotations

import logging
import threading
from concurrent.futures import ThreadPoolExecutor, wait
from pathlib import Path

from src.agents.base import STREAM_ERROR, SYSTEM_PROMPT, run_agent
from src.agents.judge import judge_battle
from src.agents.models import ModelUnavailable, build_model, estimate_cost
from src.agents.tools import get_tools
from src.agents.types import AgentResult, Limits, ModelClient, ToolContext
from src.api.services.scoring import final_scores, pick_winner

log = logging.getLogger(__name__)

DATA_DIR = Path(__file__).resolve().parents[2] / "data"
COORDINATOR_GRACE_S = 30
_executor = ThreadPoolExecutor(max_workers=8, thread_name_prefix="agent")


def limits_from(config) -> Limits:
    return Limits(
        max_steps=int(config.get("MAX_STEPS", 8)),
        max_seconds=float(config.get("AGENT_WALL_TIME_S", 90)),
        max_tokens=int(config.get("MAX_TOKENS_PER_AGENT", 20_000)),
    )


def task_files_dir(task: dict, config) -> Path | None:
    folder = Path(config.get("DATA_DIR", DATA_DIR)) / "task_files" / str(task.get("slug", ""))
    return folder if task.get("slug") and folder.is_dir() else None


class _Battle:
    """Shared state of one running battle; events after `close()` are dropped."""

    def __init__(self, battle_id, store):
        self.id, self.store = battle_id, store
        self.config = getattr(store, "engine_config", None) or {}
        self.closed = False
        self.errored: set[str] = set()  # labels that already got an agent_error event
        self.expired: set[str] = set()  # timed out: whatever their worker does later is dropped
        self.lock = threading.Lock()

    def emit(self, kind, payload):
        with self.lock:
            if self.closed or payload.get("participant_label") in self.expired:
                return
            if kind == "agent_error":
                self.errored.add(payload.get("participant_label"))
            self.store.append_event(self.id, kind, payload)

    def update(self, label, fields):
        with self.lock:
            # the judge's score reaches a timed-out participant too; its late worker does not
            if not self.closed and (label not in self.expired or "score" in fields):
                self.store.update_participant(self.id, label, fields)

    def expire(self, label, message):
        """The terminal state of a participant that ran out of time, set before judging."""
        with self.lock:
            self.expired.add(label)
            self.errored.add(label)
            self.store.update_participant(self.id, label, {"status": "error", "error": message})
            self.store.append_event(
                self.id, "agent_error", {"participant_label": label, "error": message}
            )

    def close(self):
        with self.lock:
            self.closed = True


def start_battle(battle_id: int, store) -> None:
    """Mark the battle running and start its agents; returns at once."""
    battle = _Battle(battle_id, store)
    view = store.runner_view(battle_id)
    labels = [p["label"] for p in view["participants"]]
    store.set_battle_status(battle_id, "running")
    battle.emit(
        "battle_started",
        {"participant_label": None, "task_title": view["task"].get("title"), "labels": labels},
    )
    futures = [
        _executor.submit(run_participant, battle, view["task"], p["label"], p["agent"])
        for p in view["participants"]
    ]
    threading.Thread(
        target=coordinate, args=(battle, labels, futures), daemon=True, name=f"battle-{battle_id}"
    ).start()


def run_participant(battle: _Battle, task: dict, label: str, agent: dict) -> AgentResult | None:
    """Run one agent; any exception becomes an `agent_error` and an `error` participant."""
    config = battle.config

    def emit(kind, payload):
        battle.emit(kind, {"participant_label": label, **payload})

    try:
        emit("agent_started", {})
        battle.update(label, {"status": "running"})
        model = build_model(agent, config, solution=task.get("solution"))
        ctx = ToolContext(task_files_dir(task, config), float(config.get("TOOL_TIMEOUT_S", 5)))
        result = run_agent(
            model,
            get_tools(agent.get("tools", [])),
            task["prompt"],
            ctx,
            limits_from(config),
            emit,
            system_prompt=agent.get("system_prompt") or SYSTEM_PROMPT,
        )
    except ModelUnavailable as err:
        log.warning("Participant %s of battle %s: %s", label, battle.id, err)
        _fail(battle, label, f"Model not available: {err}", shown=STREAM_ERROR)
        return None
    except Exception as err:
        log.exception("Participant %s of battle %s failed", label, battle.id)
        _fail(battle, label, f"{type(err).__name__}: {err}", shown=STREAM_ERROR)
        return None
    cost = estimate_cost(agent.get("model", ""), result.input_tokens, result.output_tokens)
    battle.update(
        label,
        {
            "status": result.status,
            "final_answer": result.final_answer,
            "steps": result.steps,
            "input_tokens": result.input_tokens,
            "output_tokens": result.output_tokens,
            "cost_usd": cost,
            "duration_ms": result.duration_ms,
            "error": result.error,
        },
    )
    if result.status == "error":
        if label not in battle.errored:
            emit("agent_error", {"error": STREAM_ERROR})
    else:
        emit(
            "agent_finished",
            {
                "status": result.status,
                "final_answer": result.final_answer,
                "steps": result.steps,
                "duration_ms": result.duration_ms,
                "cost_usd": cost,
            },
        )
    return result


def _fail(battle, label, message, shown=None):
    """Keep `message` with the participant; stream `shown`, which names no provider."""
    battle.update(label, {"status": "error", "error": message})
    battle.emit("agent_error", {"participant_label": label, "error": shown or message})


def coordinate(battle: _Battle, labels: list[str], futures) -> None:
    """Wait for every agent (at most the wall time + a grace period), then finish."""
    timeout = limits_from(battle.config).max_seconds + COORDINATOR_GRACE_S
    try:
        _, pending = wait(futures, timeout=timeout)
        for label, future in zip(labels, futures, strict=True):
            if future in pending:
                battle.expire(label, f"Agent did not finish within {timeout:g} s")
        finish_battle(battle)
    except Exception:
        log.exception("Battle %s could not be finished", battle.id)
        battle.store.set_battle_status(battle.id, "failed")
        battle.emit(
            "battle_finished", {"participant_label": None, "status": "failed", "winner_label": None}
        )
    finally:
        battle.close()


def judge_model(battle: _Battle) -> ModelClient | None:
    """The LLM judge in live mode when JUDGE_AGENT_SLUG names a usable profile, else None
    (the offline MockJudge)."""
    config = battle.config
    slug = config.get("JUDGE_AGENT_SLUG")
    if config.get("AGENTARENA_MODE", "mock") == "mock" or not slug:
        return None
    profile = battle.store.agent_by_slug(slug)
    if profile is None or profile.get("provider") == "mock":
        return None
    try:
        return build_model(profile, config)
    except ModelUnavailable as err:
        log.warning("Judge %s unavailable, using the offline judge: %s", slug, err)
        return None


def finish_battle(battle: _Battle) -> None:
    """Judge the answers, score and rank the participants, then close the battle."""
    battle.store.set_battle_status(battle.id, "judging")
    battle.emit("judging_started", {"participant_label": None})
    view = battle.store.runner_view(battle.id)
    participants = [
        {
            "label": p["label"],
            "status": p.get("status"),
            "final_answer": p.get("final_answer"),
            "duration_ms": p.get("duration_ms") or 0,
            "cost_usd": p.get("cost_usd") or 0.0,
        }
        for p in view["participants"]
    ]
    answers = {p["label"]: p["final_answer"] for p in participants}
    verdicts = judge_battle(view["task"], answers, judge_model(battle))
    scored = final_scores(participants, verdicts)
    winner = pick_winner(scored)
    for score in scored:
        battle.update(score["label"], {"score": {**score, "reason": score["judge_reason"]}})
    battle.emit(
        "judge_result",
        {
            "participant_label": None,
            "verdicts": [
                {
                    "label": s["label"],
                    "check_passed": s["check_passed"],
                    "judge_score": s["judge_score"],
                    "reason": s["judge_reason"],
                    "final_score": s["final_score"],
                }
                for s in scored
            ],
            "winner_label": winner,
        },
    )
    battle.store.set_battle_status(battle.id, "finished", winner)
    battle.emit(
        "battle_finished", {"participant_label": None, "status": "finished", "winner_label": winner}
    )
