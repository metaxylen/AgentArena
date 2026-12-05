"""In-memory data for the demo: fixtures from data/*.json, battles and votes.

Nothing is written to disk. Every method takes the lock, so request threads (the SSE stream
runs in its own thread per connection) never see a half-updated battle.
"""

import itertools
import json
import threading
import time
from pathlib import Path

from .demo_battles import build_battle

CATEGORIES = ("math", "code", "file_qa", "reasoning", "arena_hard")
LEADERBOARD_CATEGORIES = ("all", "math", "code", "file_qa", "reasoning")
MIN_AGENTS, MAX_AGENTS = 2, 4
ELO_K = 16
MAX_LATEST = 50

# fields of the seed tuples in data/leaderboard_seed.json
SEED_FIELDS = (
    "elo",
    "battles",
    "wins",
    "losses",
    "ties",
    "avg_score",
    "avg_time_s",
    "avg_cost_usd",
    "vote_win_rate",
)


def _load(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def is_id(value):
    """An integer id; True and False are ints in Python but never ids."""
    return isinstance(value, int) and not isinstance(value, bool)


def time_ago(seconds):
    if seconds < 60:
        return "just now"
    for unit, size in (("d", 86400), ("h", 3600), ("m", 60)):
        if seconds >= size:
            return f"{int(seconds // size)}{unit} ago"


class DemoStoreError(Exception):
    """A request the store refuses: carries the HTTP status and the API error code."""

    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class DemoStore:
    def __init__(self, data_dir, time_scale=2.2):
        data_dir = Path(data_dir)
        self._lock = threading.RLock()
        self.time_scale = time_scale
        self._tasks = _load(data_dir / "tasks.json")
        self._agents = _load(data_dir / "agents.json")
        self._latest = _load(data_dir / "latest_battles.json")
        self.arena_reference = _load(data_dir / "arena" / "reference.json")
        self._ids = itertools.count(1)
        self._battles = {}
        self._rows = self._seed_rows(_load(data_dir / "leaderboard_seed.json"))

    # ---------- catalog ----------

    def tasks(self, category=None):
        with self._lock:
            return [self._public_task(t) for t in self._tasks if category in (None, t["category"])]

    def task(self, task_id):
        with self._lock:
            task = self._find(self._tasks, task_id)
            return self._public_task(task) if task else None

    def agents(self):
        with self._lock:
            return [self._public_agent(a) for a in self._agents]

    @staticmethod
    def _find(items, item_id):
        return next((i for i in items if i["id"] == item_id), None)

    @staticmethod
    def _public_task(task):
        return {k: v for k, v in task.items() if k != "solution"}

    @staticmethod
    def _public_agent(agent):
        keys = (
            "id",
            "slug",
            "display_name",
            "provider",
            "model",
            "enabled",
            "disabled_reason",
            "color",
            "tools",
        )
        return {k: agent[k] for k in keys}

    # ---------- battles ----------

    def create_battle(self, task_id, agent_ids):
        if not isinstance(agent_ids, list) or not all(is_id(i) for i in agent_ids):
            raise DemoStoreError(400, "bad_request", "agent_ids must be a list of agent ids")
        if len(set(agent_ids)) != len(agent_ids):
            raise DemoStoreError(400, "bad_request", "Pick each agent only once")
        if not MIN_AGENTS <= len(agent_ids) <= MAX_AGENTS:
            raise DemoStoreError(400, "bad_request", f"Pick {MIN_AGENTS} to {MAX_AGENTS} agents")
        with self._lock:
            task = self._find(self._tasks, task_id)
            if task is None:
                raise DemoStoreError(404, "not_found", f"Task {task_id} does not exist")
            agents = [self._find(self._agents, i) for i in agent_ids]
            if None in agents:
                raise DemoStoreError(404, "not_found", "One of the agents does not exist")
            disabled = [a["display_name"] for a in agents if not a["enabled"]]
            if disabled:
                raise DemoStoreError(
                    400, "bad_request", f"{', '.join(disabled)} is not available right now"
                )
            battle_id = next(self._ids)
            participants, events, winner = build_battle(battle_id, task, agents, self.time_scale)
            for number, participant in enumerate(participants, 1):
                participant["id"] = battle_id * 10 + number
            self._battles[battle_id] = {
                "id": battle_id,
                "task": task,
                "participants": participants,
                "events": events,
                "winner_label": winner,
                "finished": False,
                "vote": None,
            }
            return battle_id

    def battle(self, battle_id):
        """Battle state for the visitor, names hidden until the visitor voted."""
        with self._lock:
            battle = self._battles.get(battle_id)
            if battle is None:
                return None
            voted = battle["vote"] is not None
            task = battle["task"]
            return {
                "battle": {
                    "id": battle_id,
                    "status": "finished" if battle["finished"] else "pending",
                    "task": {
                        k: task[k] for k in ("id", "title", "category", "difficulty", "prompt")
                    },
                    "voted": voted,
                    "winner_label": battle["winner_label"] if battle["finished"] else None,
                    "max_steps": 8,
                },
                "participants": [
                    self._public_participant(p, voted) for p in battle["participants"]
                ],
                "last_event_id": len(battle["events"]) - 1,
            }

    @staticmethod
    def _public_participant(p, reveal):
        agent = p["agent"]
        return {
            "id": p["id"],
            "label": p["label"],
            "steps": p["steps"],
            "duration_ms": p["duration_ms"],
            "cost_usd": p["cost_usd"],
            "final_answer": p["final_answer"],
            "score": p["score"],
            "display_name": agent["display_name"] if reveal else None,
            "model": agent["model"] if reveal else None,
            "provider": agent["provider"] if reveal else None,
        }

    def events(self, battle_id):
        with self._lock:
            battle = self._battles.get(battle_id)
            return None if battle is None else list(battle["events"])

    def mark_finished(self, battle_id):
        """Called when the judge's verdict goes out: from then on the battle can be voted."""
        with self._lock:
            self._battles[battle_id]["finished"] = True

    def latest(self):
        with self._lock:
            now = time.time()
            return [
                {
                    **{k: v for k, v in entry.items() if k != "voted_at"},
                    "time_ago": time_ago(now - entry["voted_at"])
                    if "voted_at" in entry
                    else entry["time_ago"],
                }
                for entry in self._latest
            ]

    # ---------- votes and leaderboard ----------

    def vote(self, battle_id, participant_id):
        """Record the visitor's vote (participant id, None = tie); returns the reveal list."""
        with self._lock:
            battle = self._battles.get(battle_id)
            if battle is None:
                raise DemoStoreError(404, "not_found", f"Battle {battle_id} does not exist")
            if not battle["finished"]:
                raise DemoStoreError(
                    409, "conflict", "The battle is still running, vote after the judge's verdict"
                )
            if battle["vote"] is not None:
                raise DemoStoreError(409, "conflict", "You already voted on this battle")
            ids = {p["id"] for p in battle["participants"]}
            if participant_id is not None and participant_id not in ids:
                raise DemoStoreError(
                    400, "bad_request", "participant_id is not part of this battle"
                )
            battle["vote"] = {"participant_id": participant_id}
            self._apply_vote(battle, participant_id)
            self._latest.insert(0, self._latest_entry(battle, participant_id))
            del self._latest[MAX_LATEST:]
            return [
                {
                    "label": p["label"],
                    "display_name": p["agent"]["display_name"],
                    "model": p["agent"]["model"],
                    "provider": p["agent"]["provider"],
                }
                for p in battle["participants"]
            ]

    def _latest_entry(self, battle, participant_id):
        winner = next((p for p in battle["participants"] if p["id"] == participant_id), None)
        return {
            "id": f"b-{battle['id']}",
            "task_id": battle["task"]["id"],
            "task_title": battle["task"]["title"],
            "category": battle["task"]["category"],
            "agents": [p["agent"]["display_name"] for p in battle["participants"]],
            "winner": winner["agent"]["display_name"] if winner else "Tie",
            "voted_at": time.time(),
        }

    def _apply_vote(self, battle, participant_id):
        """Elo (per pair), W-L-T (per agent, once per battle) and vote stats for the 'all' board and the task's category board."""
        boards = ["all"] + (
            [battle["task"]["category"]] if battle["task"]["category"] in self._rows else []
        )
        parts = battle["participants"]
        for board in boards:
            rows = self._rows[board]
            for p in parts:
                row = rows[p["agent"]["slug"]]
                row["battles"] += 1
                row["votes_cast"] += 1
                # one result per agent per battle, so wins + losses + ties == battles
                if participant_id is None:
                    row["ties"] += 1
                elif p["id"] == participant_id:
                    row["wins"] += 1
                else:
                    row["losses"] += 1
            for a, b in itertools.combinations(parts, 2):
                if participant_id is None:
                    result_a = 0.5
                else:
                    result_a = (
                        1.0
                        if a["id"] == participant_id
                        else 0.0
                        if b["id"] == participant_id
                        else None
                    )
                if result_a is None:
                    continue  # neither of the pair was the pick: no information about this pair
                self._rate(rows[a["agent"]["slug"]], rows[b["agent"]["slug"]], result_a)
            if participant_id is not None:
                rows[next(p for p in parts if p["id"] == participant_id)["agent"]["slug"]][
                    "votes_won"
                ] += 1

    @staticmethod
    def _rate(row_a, row_b, result_a):
        expected_a = 1 / (1 + 10 ** ((row_b["elo"] - row_a["elo"]) / 400))
        delta = ELO_K * (result_a - expected_a)
        row_a["elo"] += delta
        row_b["elo"] -= delta

    def _seed_rows(self, seed):
        boards = {}
        for board, per_agent in seed.items():
            boards[board] = {}
            for slug, values in per_agent.items():
                row = dict(zip(SEED_FIELDS, values, strict=True))
                row["elo"] = float(row["elo"])
                row["votes_cast"] = round(row["battles"] * 0.6)
                row["votes_won"] = round(row["votes_cast"] * row["vote_win_rate"] / 100)
                boards[board][slug] = row
        return boards

    def leaderboard(self, category="all"):
        with self._lock:
            by_slug = {a["slug"]: a for a in self._agents}
            rows = []
            for slug, row in self._rows[category].items():
                agent = by_slug[slug]
                battles = row["battles"]
                rows.append(
                    {
                        "agent_id": agent["id"],
                        "slug": slug,
                        "display_name": agent["display_name"],
                        "provider": agent["provider"],
                        "color": agent["color"],
                        "elo": round(row["elo"]),
                        "battles": battles,
                        "wins": row["wins"],
                        "losses": row["losses"],
                        "ties": row["ties"],
                        "win_rate": round(100 * row["wins"] / battles, 1) if battles else 0.0,
                        "avg_score": row["avg_score"],
                        "avg_duration_ms": round(row["avg_time_s"] * 1000),
                        "avg_cost_usd": row["avg_cost_usd"],
                        "vote_win_rate": round(100 * row["votes_won"] / row["votes_cast"], 1)
                        if row["votes_cast"]
                        else 0.0,
                    }
                )
            return sorted(rows, key=lambda r: r["elo"], reverse=True)
