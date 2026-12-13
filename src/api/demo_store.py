"""In-memory data for the demo: fixtures from data/*.json, battles and votes.

Battles and votes are also saved to `battles_file` (T-211, see `persistence.py`) when one is
given, and `load()` brings them back after a restart. Every method takes the lock, so request
threads (the SSE stream runs in its own thread per connection) never see a half-updated battle.
"""

import json
import logging
import math
import threading
import time
from collections import deque
from pathlib import Path

from . import persistence
from .demo_battles import VISITOR_SOLUTION, build_battle
from .services import scoring

log = logging.getLogger(__name__)

CATEGORIES = ("math", "code", "file_qa", "reasoning", "arena_hard")
LEADERBOARD_CATEGORIES = ("all", "math", "code", "file_qa", "reasoning")
MIN_AGENTS, MAX_AGENTS = 2, 4
MAX_LATEST = 50
# Warm-start votes get timestamps this far apart, so the latest-battles list reads naturally.
WARM_VOTE_SPACING_S = 900
# The visitor recorded with warm-start votes and with saved votes from before T-208; a real
# visitor id is 16 hex digits (`secrets.token_hex(8)`), so it can never be "demo".
DEMO_VISITOR = "demo"
RATE_WINDOW_S = 3600  # battles per visitor are counted over the last hour (T-208)

# Tasks visitors submit (S-03): judge-only, no files (so no file_qa), ids from 1001 so they
# never meet the catalog's ids.
VISITOR_TASK_FIRST_ID = 1001
VISITOR_CATEGORIES = ("math", "code", "reasoning", "arena_hard")
DIFFICULTIES = ("easy", "medium", "hard")
VISITOR_TASK_CAP = 200  # the catalog stops growing here, so memory and the file stay small
VISITOR_TASK_FIELDS = ("id", "title", "prompt", "category", "difficulty")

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

    def __init__(self, status, code, message, retry_after=None):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message
        self.retry_after = retry_after  # seconds, sent as the Retry-After header of a 429


class DemoStore:
    def __init__(
        self, data_dir, time_scale=2.2, battles_file=None, battles_per_hour=None, tasks_per_hour=5
    ):
        data_dir = Path(data_dir)
        self._battles_file = battles_file
        # None, 0 or a negative number = no limit
        self._battles_per_hour = (
            battles_per_hour if battles_per_hour and battles_per_hour > 0 else None
        )
        self._created = {}  # visitor -> deque of creation times (memory only, T-208)
        self._tasks_per_hour = tasks_per_hour if tasks_per_hour and tasks_per_hour > 0 else None
        self._submitted = {}  # visitor -> deque of task submission times (S-03)
        self._visitor_task_cap = VISITOR_TASK_CAP
        self._next_task_id = VISITOR_TASK_FIRST_ID
        self._clock = time.monotonic  # tests replace it to move the rate window
        self._lock = threading.RLock()
        self.time_scale = time_scale
        self._tasks = _load(data_dir / "tasks.json")
        self._agents = _load(data_dir / "agents.json")
        self._latest = _load(data_dir / "latest_battles.json")
        self.arena_reference = _load(data_dir / "arena" / "reference.json")
        self._next_id = 1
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

    # ---------- stats ----------

    def stats(self):
        """Counts behind the home page facts (T-311).

        Catalog numbers come from the seed files; `tools` is the number of distinct tools over
        all agents. `battles` and `votes` count what visitors created, restored and warm-started
        battles included.
        """
        with self._lock:
            catalog = [t for t in self._tasks if not t.get("submitted")]
            return {
                "tasks": len(catalog),
                "categories": len({t["category"] for t in catalog}),
                "agents": len(self._agents),
                "enabled_agents": sum(1 for a in self._agents if a["enabled"]),
                "tools": len({tool for a in self._agents for tool in a["tools"]}),
                "battles": len(self._battles),
                "votes": sum(len(b["votes"]) for b in self._battles.values()),
            }

    # ---------- battles ----------

    def create_battle(self, task_id, agent_ids, visitor=None):
        """Create and keep a battle; at most `battles_per_hour` per visitor, else 429."""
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
            self._count(self._created, self._battles_per_hour, visitor, "battles")
            battle_id = self._next_id
            self._next_id += 1
            self._build(battle_id, task, agents)
            self._save()
            return battle_id

    def _count(self, created, limit, visitor, what):
        """Sliding one-hour window per visitor; raises 429 when the visitor is at the limit."""
        if limit is None or visitor is None:
            return
        now = self._clock()
        times = created.setdefault(visitor, deque())
        while times and times[0] <= now - RATE_WINDOW_S:
            times.popleft()
        if len(times) >= limit:
            # subtract the elapsed time first: `times[0] + window - now` can round above the window
            wait = min(RATE_WINDOW_S, max(1, math.ceil(RATE_WINDOW_S - (now - times[0]))))
            raise DemoStoreError(
                429,
                "rate_limited",
                f"At most {limit} {what} per hour, try again in {wait} s",
                retry_after=wait,
            )
        times.append(now)

    # ---------- tasks visitors submit (S-03) ----------

    def submit_task(self, fields, visitor=None):
        """Add a judge-only task from checked `fields` (title, prompt, category, difficulty).

        At most `tasks_per_hour` per visitor (429) and `VISITOR_TASK_CAP` in all (409).
        """
        with self._lock:
            if sum(1 for t in self._tasks if t.get("submitted")) >= self._visitor_task_cap:
                raise DemoStoreError(409, "conflict", "The catalog is full, no new tasks for now")
            self._count(self._submitted, self._tasks_per_hour, visitor, "tasks")
            task = self._visitor_task({"id": self._next_task_id, **fields})
            self._save()
            return self._public_task(task)

    def _visitor_task(self, fields):
        """Add the task with its scripted demo answers; the caller holds the lock."""
        task = {k: fields[k] for k in VISITOR_TASK_FIELDS}
        task.update(
            slug=f"visitor-{task['id']}",
            check_type="judge_only",
            submitted=True,
            source={"label": "Submitted by a visitor"},
            solution=VISITOR_SOLUTION,
        )
        self._tasks.append(task)
        self._next_task_id = max(self._next_task_id, task["id"] + 1)
        return task

    def _build(self, battle_id, task, agents):
        """Run the scripted battle and keep it; the same inputs always give the same battle."""
        participants, events, winner = build_battle(battle_id, task, agents, self.time_scale)
        for number, participant in enumerate(participants, 1):
            participant["id"] = battle_id * 10 + number
        battle = {
            "id": battle_id,
            "task": task,
            # in the visitor's pick order: build_battle shuffles from it, so a rebuild needs it
            "agent_ids": [a["id"] for a in agents],
            "participants": participants,
            "events": events,
            "winner_label": winner,
            "finished": False,
            "votes": {},  # visitor -> vote record: one blind vote per visitor (T-208)
        }
        self._battles[battle_id] = battle
        return battle

    def battle(self, battle_id, visitor=None):
        """Battle state for `visitor`, names hidden until this visitor voted."""
        with self._lock:
            battle = self._battles.get(battle_id)
            if battle is None:
                return None
            voted = visitor is not None and visitor in battle["votes"]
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
                    self._public_participant(p, voted, battle["finished"])
                    for p in battle["participants"]
                ],
                "last_event_id": len(battle["events"]) - 1,
            }

    @staticmethod
    def _public_participant(p, reveal, judged):
        """`reveal`: the visitor voted, so names show. `judged`: the verdict was streamed, so
        the answer and the score show (T-307: before that the result would leak via curl)."""
        agent = p["agent"]
        return {
            "id": p["id"],
            "label": p["label"],
            "steps": p["steps"],
            "duration_ms": p["duration_ms"],
            "cost_usd": p["cost_usd"],
            "final_answer": p["final_answer"] if judged else None,
            "score": p["score"] if judged else None,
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
            battle = self._battles[battle_id]
            if not battle["finished"]:  # the stream sends the verdict again on every replay
                battle["finished"] = True
                self._save()

    def latest(self, visitor=None):
        """The home page list for `visitor`: one entry per battle, newest vote first.

        A battle the visitor has not voted on keeps the vote blind: `agents` and `winner` are
        None and `hidden` is True. After their own vote they see the names and their own pick.
        The seed entries from data/latest_battles.json are not battles anyone can vote on, so
        they always show.
        """
        with self._lock:
            now = time.time()
            return [self._public_latest(entry, visitor, now) for entry in self._latest]

    def _public_latest(self, entry, visitor, now):
        if "battle_id" not in entry:  # a seed entry
            return {**entry, "hidden": False}
        battle = self._battles[entry["battle_id"]]
        vote = battle["votes"].get(visitor) if visitor is not None else None
        public = {
            "id": f"b-{battle['id']}",
            "task_id": battle["task"]["id"],
            "task_title": battle["task"]["title"],
            "category": battle["task"]["category"],
            "agents": None,
            "winner": None,
            "hidden": vote is None,
            "time_ago": time_ago(now - entry["voted_at"]),
        }
        if vote is not None:
            parts = battle["participants"]
            pick = next((p for p in parts if p["id"] == vote["participant_id"]), None)
            public["agents"] = [p["agent"]["display_name"] for p in parts]
            public["winner"] = pick["agent"]["display_name"] if pick else "Tie"
        return public

    # ---------- votes and leaderboard ----------

    def vote(self, battle_id, participant_id, visitor=DEMO_VISITOR):
        """Record `visitor`'s vote (participant id, None = tie); returns the reveal list.

        Each visitor votes once per battle (a second vote is 409); every vote counts once on
        the leaderboard.
        """
        with self._lock:
            battle = self._battles.get(battle_id)
            if battle is None:
                raise DemoStoreError(404, "not_found", f"Battle {battle_id} does not exist")
            if not battle["finished"]:
                raise DemoStoreError(
                    409, "conflict", "The battle is still running, vote after the judge's verdict"
                )
            if visitor in battle["votes"]:
                raise DemoStoreError(409, "conflict", "You already voted on this battle")
            ids = {p["id"] for p in battle["participants"]}
            if participant_id is not None and participant_id not in ids:
                raise DemoStoreError(
                    400, "bad_request", "participant_id is not part of this battle"
                )
            self._record_vote(battle, participant_id, visitor, time.time())
            self._save()
            return [
                {
                    "label": p["label"],
                    "display_name": p["agent"]["display_name"],
                    "model": p["agent"]["model"],
                    "provider": p["agent"]["provider"],
                }
                for p in battle["participants"]
            ]

    def _record_vote(self, battle, participant_id, visitor, at):
        """Count a vote everywhere it shows: the battle, the leaderboard rows, the latest list."""
        battle["votes"][visitor] = {"visitor": visitor, "participant_id": participant_id, "at": at}
        self._apply_vote(battle, participant_id)
        # one entry per battle: the newest vote moves it to the top (names are added per
        # visitor in `latest`, so nothing here can leak them)
        self._latest = [e for e in self._latest if e.get("battle_id") != battle["id"]]
        self._latest.insert(0, {"battle_id": battle["id"], "voted_at": at})
        del self._latest[MAX_LATEST:]

    def _apply_vote(self, battle, participant_id):
        """Count the vote on the "all" board and on the battle's category board (T-402)."""
        category = battle["task"]["category"]
        for board in ["all"] + ([category] if category in self._rows else []):
            scoring.apply_vote(self._rows[board], battle["participants"], participant_id)

    # ---------- saving and loading (T-211) ----------

    def _save(self):
        """Write every battle's inputs and votes; the caller holds the lock."""
        if not self._battles_file:
            return
        battles = [
            {
                "id": b["id"],
                "task_id": b["task"]["id"],
                "agent_ids": b["agent_ids"],
                "finished": b["finished"],
                "votes": list(b["votes"].values()),
            }
            for b in self._battles.values()
        ]
        tasks = [{k: t[k] for k in VISITOR_TASK_FIELDS} for t in self._tasks if t.get("submitted")]
        try:
            persistence.write_battles(self._battles_file, self._next_id, battles, tasks)
        except OSError as err:
            # the battle still works in memory; only a restart would lose it
            log.error("Could not save battles to %s: %s", self._battles_file, err)

    def load(self, warm_file=None):
        """Bring back the saved battles, or warm-start from `warm_file` when nothing was saved.

        Only runs with a `battles_file`. A corrupt file starts clean (and is not warm-started,
        so a reset is always explicit). Loading never writes: the next battle or vote does.
        """
        if not self._battles_file:
            return
        saved = persistence.read_battles(self._battles_file)
        with self._lock:
            if saved is not None:
                self._restore(saved)
            elif warm_file is not None and not Path(self._battles_file).exists():
                self._warm_start(persistence.read_warm_start(warm_file) or [])

    def _restore(self, saved):
        for entry in saved.get("tasks") or []:  # before the battles that use them (S-03)
            try:
                if not is_id(entry["id"]) or entry["id"] < VISITOR_TASK_FIRST_ID:
                    raise ValueError("not a visitor task id")
                if entry["category"] not in VISITOR_CATEGORIES:
                    raise ValueError("unknown category")
                if entry["difficulty"] not in DIFFICULTIES:
                    raise ValueError("unknown difficulty")
                if not all(isinstance(entry[k], str) for k in ("title", "prompt")):
                    raise ValueError("title and prompt must be strings")
                self._visitor_task(entry)
            except (KeyError, TypeError, ValueError) as err:
                log.warning("Skipping saved task %r: %s", entry, err)
        votes = []
        for entry in saved["battles"]:
            try:
                task = self._find(self._tasks, entry["task_id"])
                agents = [self._find(self._agents, i) for i in entry["agent_ids"]]
                if not is_id(entry["id"]) or task is None or None in agents:
                    raise ValueError("unknown battle, task or agent id")
                battle = self._build(entry["id"], task, agents)
                battle["finished"] = entry["finished"] is True
                ids = {p["id"] for p in battle["participants"]}
                visitors = set()
                for vote in entry["votes"]:
                    if vote["participant_id"] is not None and vote["participant_id"] not in ids:
                        raise ValueError("vote for a participant outside the battle")
                    visitor = vote.get("visitor") or DEMO_VISITOR
                    if visitor in visitors:
                        continue  # one vote per visitor: keep the first one in the file
                    visitors.add(visitor)
                    votes.append((float(vote["at"]), battle, visitor, vote))
            except (KeyError, TypeError, ValueError) as err:
                log.warning("Skipping saved battle %r: %s", entry, err)
                if isinstance(entry, dict) and is_id(entry.get("id")):
                    self._battles.pop(entry["id"], None)  # built before its vote turned out bad
        # Elo depends on the order of votes, so replay them in the order they were cast.
        for at, battle, visitor, vote in sorted(votes, key=lambda v: v[0]):
            self._record_vote(battle, vote["participant_id"], visitor, at)
        self._next_id = max(saved["next_id"], max(self._battles, default=0) + 1)

    def _warm_start(self, entries):
        by_task = {t["slug"]: t for t in self._tasks}
        by_agent = {a["slug"]: a for a in self._agents}
        first_vote_at = time.time() - WARM_VOTE_SPACING_S * len(entries)
        for number, entry in enumerate(entries):
            try:
                task = by_task[entry["task_slug"]]
                agents = [by_agent[slug] for slug in entry["agent_slugs"]]
            except (KeyError, TypeError) as err:
                log.warning("Skipping warm-start battle %r: unknown %s", entry, err)
                continue
            battle = self._build(self._next_id, task, agents)
            self._next_id += 1
            battle["finished"] = True
            if "vote_slug" not in entry:
                continue  # left without a vote on purpose
            pick = next(
                (p for p in battle["participants"] if p["agent"]["slug"] == entry["vote_slug"]),
                None,
            )
            if entry["vote_slug"] is not None and pick is None:
                log.warning("Warm-start battle %r: vote_slug is not one of its agents", entry)
                continue
            at = first_vote_at + WARM_VOTE_SPACING_S * number
            self._record_vote(battle, pick["id"] if pick else None, DEMO_VISITOR, at)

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
