"""Battles run by the real engine (T-303), mixed into `DemoStore`.

With `ENGINE=real` a new battle starts with no events; `src/agents/runner.py` fills them in
while the agents work, through the store interface below. The SSE stream sends them as they
arrive. Live battles are kept in memory only: a restart cannot replay a real model run, so
they are not written to the battles file.
"""

import json
import random
import time

LABELS = "ABCD"
JUDGE_PASS = 6  # a judge-only answer at or above this counts as solved


def display_arguments(arguments):
    """The frontend shows tool arguments as text, like the scripted battles do."""
    if isinstance(arguments, dict) and len(arguments) == 1:
        (value,) = arguments.values()
        if isinstance(value, str):
            return value
    return arguments if isinstance(arguments, str) else json.dumps(arguments)


def live_outcome(participant):
    """ "right", "wrong" or "error" for a judged live run, like a scripted run's `outcome`."""
    if participant.get("status") == "error":
        return "error"
    score = participant.get("score") or {}
    passed = score.get("check_passed")
    if passed is None:  # judge-only task: the judge's 0 to 10 score decides
        passed = (score.get("judge_score") or 0) >= JUDGE_PASS
    return "right" if passed else "wrong"


class LiveBattles:
    """Needs `self._lock`, `self._battles`, `self._agents` and `self.engine_config`."""

    def _build_live(self, battle_id, task, agents):
        order = list(agents)
        # blind: the battle id is public, so the order must not come from it
        random.SystemRandom().shuffle(order)
        battle = {
            "id": battle_id,
            "task": task,
            "agent_ids": [a["id"] for a in agents],
            "participants": [
                {
                    "id": battle_id * 10 + number,
                    "label": label,
                    "agent": agent,
                    "status": "queued",
                    "steps": 0,
                    "duration_ms": None,
                    "cost_usd": 0.0,
                    "final_answer": None,
                    "score": None,
                    "outcome": None,
                }
                for number, (label, agent) in enumerate(zip(LABELS, order, strict=False), 1)
            ],
            "events": [],
            "winner_label": None,
            "finished": False,
            "live": True,
            "status": "pending",
            "started": time.monotonic(),
            "votes": {},
        }
        self._battles[battle_id] = battle
        return battle

    def is_live(self, battle_id):
        with self._lock:
            battle = self._battles.get(battle_id)
            return bool(battle and battle.get("live"))

    # ---------- the runner's store interface (src/agents/runner.py) ----------

    def runner_view(self, battle_id):
        with self._lock:
            battle = self._battles[battle_id]
            return {
                "task": dict(battle["task"]),
                "participants": [dict(p) for p in battle["participants"]],
            }

    def append_event(self, battle_id, kind, payload):
        with self._lock:
            battle = self._battles[battle_id]
            event = {"type": kind, **payload}
            event["duration_ms"] = int((time.monotonic() - battle["started"]) * 1000)
            if kind == "tool_call":
                event["arguments"] = display_arguments(event.get("arguments"))
            battle["events"].append(event)

    def update_participant(self, battle_id, label, fields):
        with self._lock:
            battle = self._battles[battle_id]
            participant = next(p for p in battle["participants"] if p["label"] == label)
            participant.update(fields)
            if "score" in fields:  # the stats (T-414) read the scripted runs' `outcome`
                participant["outcome"] = live_outcome(participant)

    def set_battle_status(self, battle_id, status, winner_label=None):
        with self._lock:
            battle = self._battles[battle_id]
            battle["status"] = status
            if status in ("finished", "failed"):
                battle["finished"] = True
                battle["winner_label"] = winner_label

    def agent_by_slug(self, slug):
        with self._lock:
            return next((dict(a) for a in self._agents if a["slug"] == slug), None)
