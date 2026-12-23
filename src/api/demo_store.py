"""In-memory data for the demo: fixtures from data/*.json, battles and votes.

Battles and votes are also saved to `battles_file` (T-211, see `persistence.py`) when one is
given, and `load()` brings them back after a restart. Every method takes the lock, so request
threads (the SSE stream runs in its own thread per connection) never see a half-updated battle.
"""

import json
import logging
import math
import re
import secrets
import statistics
import threading
import time
from collections import deque
from pathlib import Path

from . import persistence
from .demo_battles import VISITOR_SOLUTION, build_battle
from .live_battles import LiveBattles
from .recorded import build_recorded_battle, load_runs, recording_summary
from .services import scoring

log = logging.getLogger(__name__)

CATEGORIES = ("math", "code", "file_qa", "reasoning", "arena_hard")
LEADERBOARD_CATEGORIES = ("all", "math", "code", "file_qa", "reasoning")
MIN_AGENTS, MAX_AGENTS = 2, 4
# blind: names hidden until the visitor votes; side: names from the start, no vote (T-411)
MODES = ("blind", "side")
MAX_LATEST = 50
# Warm-start votes get timestamps this far apart, so the latest-battles list reads naturally.
WARM_VOTE_SPACING_S = 900
# The visitor recorded with warm-start votes and with saved votes from before T-208; a real
# visitor id is 16 hex digits (`secrets.token_hex(8)`), so it can never be "demo".
DEMO_VISITOR = "demo"
MIN_RANKED_VOTES = 10  # a recorded agent with fewer is shown but not ranked
REPLAY_CAP_MS = 13_000  # the slowest lane of a replayed recording
RATE_WINDOW_S = 3600  # battles per visitor are counted over the last hour (T-208)

# T-412: the seed rows carry no match history, so each seeded win, loss and tie counts as one
# game against this stand-in opponent; real votes add the real pairs on top.
FIELD = "__field__"
# S-09: Elo points kept per agent and board; the oldest (the seeded curve first) drop out
HISTORY_LIMIT = 200
SEED_PATTERN = re.compile(r"[0-9a-f]{32}")  # what `secrets.token_hex(16)` makes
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
    for unit, size in (("d", 86400), ("h", 3600), ("min", 60)):
        if seconds >= size:  # worded like the pages' own timeAgo (main.js)
            return f"{int(seconds // size)} {unit} ago"


def _seed_matches(rows):
    """One game against FIELD per seeded win, loss and tie, spread evenly over the history.

    Each agent's results are interleaved (not all wins first), and agents take turns, so the
    replay does not drift one way before the other; the order is fixed, so the intervals are.
    """
    games = []
    for slug, row in rows.items():
        for result, count in ((1.0, row["wins"]), (0.0, row["losses"]), (0.5, row["ties"])):
            games += [((i + 0.5) / count, slug, result) for i in range(count)]
    games.sort(key=lambda g: g[0])
    return [(slug, FIELD, result) for _, slug, result in games]


def human_wait(seconds):
    """A wait as people say it: "30 seconds", "1 minute", "48 minutes" (minutes round up)."""
    if seconds < 60:
        n, unit = max(1, int(seconds)), "second"
    else:
        n, unit = math.ceil(seconds / 60), "minute"
    return f"in {n} {unit}{'' if n == 1 else 's'}"


class DemoStoreError(Exception):
    """A request the store refuses: carries the HTTP status and the API error code."""

    def __init__(self, status, code, message, retry_after=None):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message
        self.retry_after = retry_after  # seconds, sent as the Retry-After header of a 429


class DemoStore(LiveBattles):
    def __init__(
        self,
        data_dir,
        time_scale=2.2,
        battles_file=None,
        battles_per_hour=None,
        tasks_per_hour=5,
        engine="demo",
        engine_config=None,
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
        # "demo": scripted battles; "real": src/agents/runner.py runs them (T-303)
        self.engine = engine
        self.engine_config = engine_config or {}
        self._tasks = _load(data_dir / "tasks.json")
        self._agents = _load(data_dir / "agents.json")
        recorded = data_dir / "recorded_agents.json"  # replayed real runs (recorded.py)
        if recorded.exists():
            self._agents += _load(recorded)
        self._runs = load_runs(data_dir / "recorded_runs.json")
        self._latest = []  # {battle_id, voted_at}, newest vote first (votes and warm start)
        # warm-start battles whose result every visitor sees on the home list, so a first
        # visit shows some outcomes; the rest stay blind until the visitor votes
        self._showcase = set()
        self.arena_reference = _load(data_dir / "arena" / "reference.json")
        self._next_id = 1
        self._battles = {}
        self._rows = self._seed_rows(_load(data_dir / "leaderboard_seed.json"))
        # board -> the games its ratings come from, and the cached intervals (T-412)
        self._matches = {board: _seed_matches(rows) for board, rows in self._rows.items()}
        self._intervals = {}
        self._bt = {}  # board -> {slug: Bradley-Terry rating} (S-02), cached until a vote
        self._history, self._seq = {}, {}  # S-09: board -> {slug: Elo points}, next x
        for board, rows in self._rows.items():
            self._seed_history(board, rows)
        self._add_recorded_rows()

    # ---------- recorded agents ----------

    def _add_recorded_rows(self):
        """Recorded agents join every board at the starting rating, with no games and no past."""
        for board, rows in self._rows.items():
            for agent in self._agents:
                if not agent.get("recorded"):
                    continue
                rows[agent["slug"]] = dict.fromkeys(SEED_FIELDS, 0)
                rows[agent["slug"]].update(elo=float(scoring.ELO_START), votes_cast=0, votes_won=0)
                self._history[board][agent["slug"]] = deque(
                    [
                        {
                            "seq": scoring.SEED_ROUNDS,
                            "battle_id": None,
                            "at": None,
                            "elo": float(scoring.ELO_START),
                            "seed": True,
                        }
                    ],
                    maxlen=HISTORY_LIMIT,
                )

    def _groups(self, board):
        """[(rows, games)] of the seeded and the recorded agents. They never meet, so their
        intervals and fits are worked out apart and recorded votes move no seeded figure."""
        recorded = {a["slug"] for a in self._agents if a.get("recorded")}
        groups = []
        for wanted in (False, True):
            rows = {s: r for s, r in self._rows[board].items() if (s in recorded) is wanted}
            games = [m for m in self._matches[board] if (m[0] in recorded) is wanted]
            if rows:
                groups.append((rows, games))
        return groups

    def _recorded_figures(self, board, slug):
        """A recorded agent's averages over its rated battles; None before the first."""
        runs = [
            p
            for b in self._board_battles(board)
            for p in b["participants"]
            if p["agent"]["slug"] == slug
        ]
        costs = [p["cost_usd"] for p in runs if p["cost_usd"] is not None]
        if not runs:
            return dict.fromkeys(("avg_score", "avg_duration_ms", "avg_cost_usd"))
        return {
            "avg_score": round(statistics.fmean(p["score"]["final_score"] for p in runs), 1),
            "avg_duration_ms": round(statistics.fmean(p["duration_ms"] for p in runs)),
            "avg_cost_usd": round(statistics.fmean(costs), 6) if costs else None,
        }

    def _rated(self, rows):
        """Leaderboard rows without the recorded agents nobody has rated: they have no curve
        and no head-to-head record to draw."""
        return [r for r in rows if not r.get("unranked")]

    def pace(self, battle_id):
        """Stretch of the agent clock on screen. A recording plays in real time at most, and a
        long one faster: every lane by the same factor, so its slowest takes REPLAY_CAP_MS.
        Only the replay speed changes; the times shown are the measured ones."""
        with self._lock:
            battle = self._battles[battle_id]
            if not battle.get("recorded"):
                return self.time_scale
            slowest = max(p["duration_ms"] for p in battle["participants"])
        return min(self.time_scale, 1, REPLAY_CAP_MS / max(slowest, 1))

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
            listed = []
            for agent in self._agents:
                public = self._public_agent(agent)
                if agent.get("recorded"):
                    public["recorded_tasks"] = sorted(
                        t for slug, t in self._runs if slug == agent["slug"]
                    )
                listed.append(public)
            return listed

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
        public = {k: agent[k] for k in keys}
        if agent.get("recorded"):
            public["recorded"] = True
        return public

    # ---------- stats ----------

    def stats(self):
        """Counts behind the home page facts (T-311).

        Catalog numbers come from the seed files; `tools` is the number of distinct tools over
        all agents. `battles` and `votes` count what visitors created, restored and warm-started
        battles included; a battle that ran nothing (a visitor's task in the demo) is left out.
        """
        with self._lock:
            catalog = [t for t in self._tasks if not t.get("submitted")]
            return {
                "tasks": len(catalog),
                "categories": len({t["category"] for t in catalog}),
                "agents": len(self._agents),
                "enabled_agents": sum(1 for a in self._agents if a["enabled"]),
                "tools": len({tool for a in self._agents for tool in a["tools"]}),
                # a visitor's own task has no script: its battle ran nothing and is not counted
                "battles": sum(1 for b in self._battles.values() if not b.get("unscripted")),
                "votes": sum(len(b["votes"]) for b in self._battles.values()),
            }

    # ---------- battles ----------

    def create_battle(self, task_id, agent_ids, visitor=None, mode="blind", created_by=None):
        """Create and keep a battle; at most `battles_per_hour` per visitor, else 429.

        `created_by` is the signed-in username (S-06), None for an anonymous visitor."""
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
            recorded = [bool(a.get("recorded")) for a in agents]
            if any(recorded):
                if not all(recorded):
                    raise DemoStoreError(400, "bad_request", "Recorded agents race only each other")
                if any((a["slug"], task_id) not in self._runs for a in agents):
                    raise DemoStoreError(
                        400, "bad_request", "These agents have no recorded run on this task"
                    )
            self._count(self._created, self._battles_per_hour, visitor, "battles")
            battle_id = self._next_id
            self._next_id += 1
            if self.engine == "real" and not any(recorded):
                battle = self._build_live(battle_id, task, agents)
            else:
                battle = self._build(battle_id, task, agents, seed=secrets.token_hex(16))
            battle["mode"] = mode
            battle["created_by"] = created_by
            battle.setdefault("created_at", time.time())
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
                f"At most {limit} {what} per hour, try again {human_wait(wait)}",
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

    def _build(self, battle_id, task, agents, seed=None):
        """Run the scripted battle and keep it; the same inputs always give the same battle."""
        recorded = all(a.get("recorded") for a in agents)
        if recorded:
            participants, events, winner = build_recorded_battle(
                battle_id, task, agents, self._runs, self.time_scale, seed
            )
        else:
            participants, events, winner = build_battle(
                battle_id, task, agents, self.time_scale, seed
            )
        for number, participant in enumerate(participants, 1):
            participant["id"] = battle_id * 10 + number
            outcome = participant["outcome"]  # a live run sets its status itself
            status = outcome if outcome in ("limit", "error") else "done"
            participant["status"] = None if task.get("submitted") else status
        unscripted = bool(task.get("submitted"))  # no script: nothing ran, nothing to judge
        battle = {
            "id": battle_id,
            "recorded": recorded,
            "task": task,
            # in the visitor's pick order: build_battle shuffles from it, so a rebuild needs it
            "agent_ids": [a["id"] for a in agents],
            "seed": seed,  # secret: never sent to a client
            "participants": participants,
            "events": events,
            "winner_label": winner,
            "finished": unscripted,
            "unscripted": unscripted,
            "votes": {},  # visitor -> vote record: one blind vote per visitor (T-208)
            "mode": "blind",
            "created_at": time.time(),
            "created_by": None,  # the signed-in username that started it (S-06)
        }
        self._battles[battle_id] = battle
        return battle

    def start_race(self, battle_id, speed, resume=False):
        """(agent ms already run, speed) for a new stream of a scripted battle.

        `resume` joins the race that is under way, at its own speed, so a reload continues it;
        otherwise the race starts again from zero. A finished battle has no race, so a resume
        that arrives after the verdict is at the end of it."""
        with self._lock:
            battle = self._battles[battle_id]
            if battle["finished"]:
                return (battle["events"][-1]["duration_ms"] if resume else 0), speed
            if resume and battle.get("race"):
                return self._race_ms(battle), battle["race"][1]
            battle["race"] = (self._clock(), speed)
            return 0, speed

    def _race_ms(self, battle):
        started, speed = battle["race"]
        scale = self.pace(battle["id"])
        if scale <= 0:
            return 0
        return int((self._clock() - started) * 1000 * speed / scale)

    def battle(self, battle_id, visitor=None):
        """Battle state for `visitor`, names hidden until this visitor voted."""
        with self._lock:
            battle = self._battles.get(battle_id)
            if battle is None:
                return None
            voted = visitor is not None and visitor in battle["votes"]
            open_result = self._names_public(battle)
            reveal = voted or open_result
            task = battle["task"]
            return {
                "battle": {
                    "id": battle_id,
                    "status": battle.get("status")
                    or ("finished" if battle["finished"] else "pending"),
                    "task": {
                        k: task[k] for k in ("id", "title", "category", "difficulty", "prompt")
                    },
                    "voted": voted,
                    # a showcase battle's result is public on the home page, so it takes no
                    # vote and shows its names, like side mode (T-604-B review)
                    "mode": "side" if open_result else battle["mode"],
                    "created_by": battle["created_by"],
                    "winner_label": battle["winner_label"] if battle["finished"] else None,
                    "max_steps": 8,
                    "recorded": bool(battle.get("recorded")),
                    "live": bool(battle.get("live")),  # the real engine: no speed to change
                    "unscripted": bool(battle.get("unscripted")),
                    # a scripted race under way: how far it is, so a reload joins it there
                    "race": {"elapsed_ms": self._race_ms(battle), "speed": battle["race"][1]}
                    if battle.get("race") and not battle["finished"]
                    else None,
                    "my_vote": self._my_vote(battle, visitor),
                },
                "participants": [
                    self._public_participant(p, reveal, battle["finished"])
                    for p in battle["participants"]
                ],
                "last_event_id": len(battle["events"]) - 1,
            }

    @staticmethod
    def _my_vote(battle, visitor):
        """This visitor's vote as {"participant_id", "label"} (both None = tie), else None."""
        vote = battle["votes"].get(visitor) if visitor is not None else None
        if vote is None:
            return None
        labels = {p["id"]: p["label"] for p in battle["participants"]}
        pick = vote["participant_id"]
        return {"participant_id": pick, "label": labels.get(pick)}

    def _names_public(self, battle):
        """True when anyone may see the names without voting: side mode, a showcase battle
        whose seeded verdict the home list already shows, or a battle with nothing to vote on."""
        return (
            battle["mode"] == "side"
            or battle["id"] in self._showcase
            or bool(battle.get("unscripted"))
        )

    @staticmethod
    def _public_participant(p, reveal, judged):
        """`reveal`: the visitor voted, so names show. `judged`: the verdict was streamed, so
        the answer, the score and the status show (T-307: before that the result would leak via
        curl)."""
        agent = p["agent"]
        return {
            "id": p["id"],
            "label": p["label"],
            "status": p["status"] if judged else None,  # done, limit or error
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

        A battle the visitor has not voted on keeps the vote blind: `agents`, `winner` and
        `your_pick` are None and `hidden` is True. After their own vote they see the names.
        `winner` is the judge's pick, the same one history and the battle page show;
        `your_pick` is this visitor's own vote. Either is "Tie" when nobody was picked.
        Every entry is a real battle, so each link opens (T-604-B: the old static seed list named
        battles that never existed).
        """
        with self._lock:
            now = time.time()
            return [self._public_latest(entry, visitor, now) for entry in self._latest]

    def _public_latest(self, entry, visitor, now):
        battle = self._battles[entry["battle_id"]]
        vote = battle["votes"].get(visitor) if visitor is not None else None
        showcase = battle["id"] in self._showcase  # its result is public for everyone
        public = {
            "id": f"b-{battle['id']}",
            "task_id": battle["task"]["id"],
            "task_title": battle["task"]["title"],
            "category": battle["task"]["category"],
            "agents": None,
            "winner": None,
            "your_pick": None,
            "hidden": vote is None and not showcase,
            "time_ago": time_ago(now - entry["voted_at"]),
        }
        if not public["hidden"]:
            names = {p["label"]: p["agent"]["display_name"] for p in battle["participants"]}
            public["agents"] = list(names.values())
            public["winner"] = names.get(battle["winner_label"], "Tie")
        if vote is not None:
            picked = vote["participant_id"]
            public["your_pick"] = next(
                (p["agent"]["display_name"] for p in battle["participants"] if p["id"] == picked),
                "Tie",
            )
        return public

    # ---------- history and agent card (T-416) ----------

    def history(self, visitor=None, status="finished", category=None, limit=20, offset=0):
        """One page of battles, newest first: {"battles", "total", "limit", "offset", ...}.

        `status` is "finished", "pending" or "all"; `category` None means every category.
        Names stay hidden as in `battle()`: only after this visitor's vote, or in side mode.
        """
        with self._lock:
            picked = [
                b
                for b in sorted(self._battles.values(), key=lambda b: b["id"], reverse=True)
                if status in ("all", "finished" if b["finished"] else "pending")
                and not b.get("unscripted")  # no result to list, and nothing for the TV to show
                and b.get("status") != "failed"  # no verdict either
                and category in (None, b["task"]["category"])
            ]
            return {
                "battles": [
                    self._history_item(b, visitor, self._names_public(b))
                    for b in picked[offset : offset + limit]
                ],
                "total": len(picked),
                "limit": limit,
                "offset": offset,
                "status": status,
                "category": category,
            }

    def vote_log(self, visitor=None, category=None):
        """Every human vote `visitor` may see with names, oldest first, for the export (S-12).

        Returns {"votes": [...], "hidden": n}. A vote is listed when the battle's names are
        already open to this visitor: they voted on it themselves, or its result is public
        (showcase). Every other battle can still be voted on blind, so naming its lanes here
        would let anyone look a battle up before voting; those votes are only counted in
        `hidden`. No visitor id ever leaves the store.
        """
        with self._lock:
            votes, hidden = [], 0
            for battle in sorted(self._battles.values(), key=lambda b: b["id"]):
                if category not in (None, battle["task"]["category"]):
                    continue
                if not (visitor in battle["votes"] or self._names_public(battle)):
                    hidden += len(battle["votes"])
                    continue
                names = {p["id"]: p["agent"]["display_name"] for p in battle["participants"]}
                labels = {p["id"]: p["label"] for p in battle["participants"]}
                judge = next(
                    (p for p in battle["participants"] if p["label"] == battle["winner_label"]),
                    None,
                )
                for vote in battle["votes"].values():
                    pick = vote["participant_id"]
                    votes.append(
                        {
                            "battle_id": battle["id"],
                            "voted_at": time.strftime(
                                "%Y-%m-%dT%H:%M:%SZ", time.gmtime(vote["at"])
                            ),
                            "category": battle["task"]["category"],
                            "task_id": battle["task"]["id"],
                            "task_title": battle["task"]["title"],
                            "lanes": [names[p["id"]] for p in battle["participants"]],
                            "human_pick": names.get(pick),  # None = a tie vote
                            "human_label": labels.get(pick),
                            "judge_pick": judge["agent"]["display_name"] if judge else None,
                            "judge_label": battle["winner_label"],
                            "agrees": labels.get(pick) == battle["winner_label"],
                            "yours": vote["visitor"] == visitor,
                        }
                    )
            votes.sort(key=lambda v: (v["voted_at"], v["battle_id"]))
            return {"votes": votes, "hidden": hidden}

    @staticmethod
    def _history_item(battle, visitor, names_public):
        vote = battle["votes"].get(visitor) if visitor is not None else None
        reveal = vote is not None or names_public
        task = battle["task"]
        created = time.gmtime(battle["created_at"])
        item = {
            "id": battle["id"],
            "task": {k: task[k] for k in ("id", "title", "category", "difficulty")},
            "mode": "side" if names_public else battle["mode"],
            "status": "finished" if battle["finished"] else "pending",
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", created),
            "winner_label": battle["winner_label"] if battle["finished"] else None,
            "voted": vote is not None,
            "my_vote": DemoStore._my_vote(battle, visitor),
            "participants": [
                {
                    "id": p["id"],
                    "label": p["label"],
                    "agent_id": p["agent"]["id"] if reveal else None,
                    "display_name": p["agent"]["display_name"] if reveal else None,
                    "model": p["agent"]["model"] if reveal else None,
                    "provider": p["agent"]["provider"] if reveal else None,
                    "color": p["agent"]["color"] if reveal else None,
                    "final_score": p["score"]["final_score"]
                    if battle["finished"] and p["score"]
                    else None,
                }
                for p in battle["participants"]
            ],
        }
        if battle.get("recorded"):
            item["recorded"] = True  # the home page and Arena TV replay scripted battles only
        return item

    def agent_card(self, agent_id, visitor=None, recent=5):
        """Profile, overall row, per-category ratings, record per opponent and recent battles.

        Recent battles are the newest finished ones with this agent that the visitor may see
        named (voted on, or side mode), so the card never tells who played a blind battle.
        """
        with self._lock:
            agent = self._find(self._agents, agent_id)
            if agent is None:
                return None
            slug = agent["slug"]
            overall = next(r for r in self.leaderboard("all") if r["slug"] == slug)
            categories = []
            for board in LEADERBOARD_CATEGORIES[1:]:
                row = next(r for r in self.leaderboard(board) if r["slug"] == slug)
                keys = ("elo", "elo_ci_low", "elo_ci_high", "battles", "win_rate")
                categories.append({"category": board, **{k: row[k] for k in keys}})
            matrix = self.matrix("all")
            listed = [a["slug"] for a in matrix["agents"]]
            index = listed.index(slug) if slug in listed else None
            opponents = (
                []
                if index is None
                else [
                    {**other, **cell}
                    for other, cell in zip(matrix["agents"], matrix["cells"][index], strict=True)
                    if cell is not None and cell["games"]
                ]
            )
            visible = [
                b
                for b in sorted(self._battles.values(), key=lambda b: b["id"], reverse=True)
                if b["finished"]
                and not b.get("unscripted")
                and b.get("status") != "failed"
                and any(p["agent"]["id"] == agent_id for p in b["participants"])
                and (self._names_public(b) or (visitor is not None and visitor in b["votes"]))
            ]
            return {
                "agent": self._public_agent(agent),
                "overall": overall,
                "categories": categories,
                "opponents": opponents,
                "recent_battles": [
                    self._history_item(b, visitor, self._names_public(b)) for b in visible[:recent]
                ],
            }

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
            if battle.get("status") == "failed":
                raise DemoStoreError(409, "conflict", "The battle failed, so there is no vote")
            if battle.get("unscripted"):
                raise DemoStoreError(
                    409, "conflict", "The demo cannot answer your own task, so there is no vote"
                )
            if battle["mode"] == "side":
                raise DemoStoreError(409, "conflict", "Side-by-side battles take no votes")
            if battle["id"] in self._showcase:
                raise DemoStoreError(
                    409, "conflict", "This battle's result is public, so it takes no votes"
                )
            if visitor in battle["votes"]:
                raise DemoStoreError(409, "conflict", "You already voted on this battle")
            ids = {p["id"] for p in battle["participants"]}
            if participant_id is not None and participant_id not in ids:
                raise DemoStoreError(
                    400, "bad_request", "participant_id is not part of this battle"
                )
            overall = self._rows["all"]
            before = {
                p["agent"]["slug"]: round(overall[p["agent"]["slug"]]["elo"])
                for p in battle["participants"]
            }
            self._record_vote(battle, participant_id, visitor, time.time())
            self._save()
            return [
                {
                    "label": p["label"],
                    "display_name": p["agent"]["display_name"],
                    "model": p["agent"]["model"],
                    "provider": p["agent"]["provider"],
                    # the move on the overall board, so the page can say what the vote did
                    "elo_before": before[p["agent"]["slug"]],
                    "elo_after": round(overall[p["agent"]["slug"]]["elo"]),
                    "elo_change": round(overall[p["agent"]["slug"]]["elo"])
                    - before[p["agent"]["slug"]],
                }
                for p in battle["participants"]
            ]

    def _record_vote(self, battle, participant_id, visitor, at):
        """Count a vote everywhere it shows: the battle, the leaderboard rows, the latest list."""
        battle["votes"][visitor] = {"visitor": visitor, "participant_id": participant_id, "at": at}
        self._apply_vote(battle, participant_id, visitor, at)
        # one entry per battle: the newest vote moves it to the top (names are added per
        # visitor in `latest`, so nothing here can leak them)
        self._latest = [e for e in self._latest if e.get("battle_id") != battle["id"]]
        self._latest.insert(0, {"battle_id": battle["id"], "voted_at": at})
        del self._latest[MAX_LATEST:]

    def _apply_vote(self, battle, participant_id, visitor, at):
        """Count the vote on the "all" board and on the battle's category board (T-402)."""
        category = battle["task"]["category"]
        pairs = scoring.vote_pairs(battle["participants"], participant_id)
        for board in ["all"] + ([category] if category in self._rows else []):
            scoring.apply_vote(self._rows[board], battle["participants"], participant_id)
            self._matches[board].extend(pairs)
            self._intervals.pop(board, None)
            self._bt.pop(board, None)
            self._add_points(board, battle, visitor, at)

    # ---------- Elo history (S-09) ----------

    def _seed_history(self, board, rows):
        """The seeded curve of every agent on `board`, x from 0 to SEED_ROUNDS.

        See `scoring.seed_history`: derived from the seeded wins, losses and ties alone, so a
        fresh demo already has curves. Seed points carry no battle and no time.
        """
        self._history[board] = {
            slug: deque(
                (
                    {"seq": x, "battle_id": None, "at": None, "elo": elo, "seed": True}
                    for x, elo in points
                ),
                maxlen=HISTORY_LIMIT,
            )
            for slug, points in scoring.seed_history(rows).items()
        }
        self._seq[board] = scoring.SEED_ROUNDS + 1

    def _add_points(self, board, battle, visitor, at):
        """One point per agent of the battle, all at the board's next x (one vote, one step).

        The history is not written to the battles file: `_restore` replays the saved votes in
        the order they were cast, which rebuilds the same points, so the file stays version 1.
        """
        seq = self._seq[board]
        self._seq[board] += 1
        for p in battle["participants"]:
            slug = p["agent"]["slug"]
            self._history[board][slug].append(
                {
                    "seq": seq,
                    "battle_id": battle["id"],
                    "at": at,
                    "elo": self._rows[board][slug]["elo"],
                    "seed": False,
                    "visitor": visitor,  # never sent out: `elo_history` builds each point
                }
            )

    def elo_history(self, category="all", visitor=None):
        """Every agent's Elo points on a board, oldest first, in leaderboard order.

        A point names its battle only when `visitor`'s own vote made it: another vote shows the
        Elo move (as the leaderboard itself does) but not which battle it was, and the board can
        tell this visitor's vote apart from others on the same battle.
        """
        with self._lock:
            rows = self._rated(self.leaderboard(category))
            history = self._history[category]
            return {
                "category": category,
                "seed_rounds": scoring.SEED_ROUNDS,
                "agents": [
                    {
                        **{k: r[k] for k in ("agent_id", "slug", "display_name", "color", "elo")},
                        "points": [
                            {
                                "seq": p["seq"],
                                "battle_id": p["battle_id"]
                                if visitor is not None and p.get("visitor") == visitor
                                else None,
                                "at": p["at"],
                                "elo": round(p["elo"]),
                                "seed": p["seed"],
                            }
                            for p in history[r["slug"]]
                        ],
                    }
                    for r in rows
                ],
            }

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
                "seed": b["seed"],
                # which agent sat in lanes A, B, ...: a restore that would move one is refused
                "lanes": [p["agent"]["id"] for p in b["participants"]],
                "finished": b["finished"],
                "mode": b["mode"],
                "created_at": b["created_at"],
                "votes": list(b["votes"].values()),
                "created_by": b["created_by"],
                "showcase": b["id"] in self._showcase,
            }
            for b in self._battles.values()
            if not b.get("live")  # a real run cannot be rebuilt from its inputs
        ]
        tasks = [{k: t[k] for k in VISITOR_TASK_FIELDS} for t in self._tasks if t.get("submitted")]
        try:
            persistence.write_battles(self._battles_file, self._next_id, battles, tasks)
        except OSError as err:
            # the battle still works in memory; only a restart would lose it
            log.error("Could not save battles to %s: %s", self._battles_file, err)

    def load(self, warm_file=None, seed_in_memory=False):
        """Bring back the saved battles, or warm-start from `warm_file` when nothing was saved.

        With a `battles_file`, a corrupt file starts clean (and is not warm-started, so a reset
        is always explicit). Without one, `seed_in_memory` still warm-starts, so a demo run with
        saving off has history too; tests leave it off and start empty. Loading never writes:
        the next battle or vote does.
        """
        if not self._battles_file:
            if seed_in_memory and warm_file is not None:
                with self._lock:
                    self._warm_start(persistence.read_warm_start(warm_file) or [])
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
            built = None
            try:
                task = self._find(self._tasks, entry["task_id"])
                agents = [self._find(self._agents, i) for i in entry["agent_ids"]]
                if not is_id(entry["id"]) or task is None or None in agents:
                    raise ValueError("unknown battle, task or agent id")
                if "lanes" in entry and "seed" not in entry:
                    raise ValueError("the seed is missing")
                seed = entry.get("seed")  # none in older files and warm-start battles
                if seed is not None and not (
                    isinstance(seed, str) and SEED_PATTERN.fullmatch(seed)
                ):
                    raise ValueError("seed must be 32 hexadecimal characters")
                if entry["id"] in self._battles:
                    raise ValueError("this battle id was saved twice")
                battle = self._build(entry["id"], task, agents, seed=seed)
                built = entry["id"]
                lanes = [p["agent"]["id"] for p in battle["participants"]]
                if entry.get("lanes", lanes) != lanes:  # files saved before have no "lanes"
                    raise ValueError("the seed does not give the saved lanes")
                battle["finished"] = entry["finished"] is True
                battle["mode"] = "side" if entry.get("mode") == "side" else "blind"
                created = entry.get("created_at")
                if isinstance(created, (int, float)) and not isinstance(created, bool):
                    battle["created_at"] = float(created)
                elif entry["votes"]:  # saved before T-416: the first vote is the best guess
                    battle["created_at"] = min(float(v["at"]) for v in entry["votes"])
                created_by = entry.get("created_by")  # files from before S-06 have none
                battle["created_by"] = created_by if isinstance(created_by, str) else None
                ids = {p["id"] for p in battle["participants"]}
                visitors, cast = set(), []  # counted only once the whole battle checks out
                for vote in entry["votes"]:
                    if vote["participant_id"] is not None and vote["participant_id"] not in ids:
                        raise ValueError("vote for a participant outside the battle")
                    visitor = vote.get("visitor") or DEMO_VISITOR
                    if visitor in visitors:
                        continue  # one vote per visitor: keep the first one in the file
                    visitors.add(visitor)
                    cast.append((float(vote["at"]), battle, visitor, vote))
                if entry.get("showcase") is True:
                    self._showcase.add(entry["id"])
                if not battle["unscripted"]:  # an unscripted task never reaches the Elo board
                    votes.extend(cast)
            except (KeyError, TypeError, ValueError) as err:
                log.warning("Skipping saved battle %r: %s", entry, err)
                self._battles.pop(built, None)  # built before something in it turned out bad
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
            battle["created_at"] = first_vote_at + WARM_VOTE_SPACING_S * number - 60
            if entry.get("showcase") is True:  # with or without a vote
                self._showcase.add(battle["id"])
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
            battle["created_at"] = at - 60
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

    def _board_intervals(self, board):
        """{slug: (ci_low, ci_high, rank_low, rank_high)} for one board, cached until a vote.

        The bootstrap replays the board's games (seed games plus vote pairs); its spread is
        moved onto the rating the board shows, so the interval always sits around that rating.
        """
        if board not in self._intervals:
            boot = {}
            for _, games in self._groups(board):
                boot.update(scoring.elo_intervals(games, k=scoring.DEMO_ELO_K))
            bounds = {}
            for slug, row in self._rows[board].items():
                elo = round(row["elo"])
                point, low, high = boot.get(slug, (0.0, 0.0, 0.0))
                bounds[slug] = (
                    min(elo, round(row["elo"] + low - point)),
                    max(elo, round(row["elo"] + high - point)),
                )
            spread = {}
            for rows, _ in self._groups(board):
                spread.update(scoring.rank_spread({s: bounds[s] for s in rows}))
            self._intervals[board] = {s: bounds[s] + spread[s] for s in bounds}
        return self._intervals[board]

    def _board_bt(self, board):
        """Bradley-Terry fit on the same games as the intervals, on the board's Elo scale.

        The fit's own mean is arbitrary, so it is moved to the mean Elo of the board's agents:
        the two columns can then be read side by side.
        """
        if board not in self._bt:
            self._bt[board] = {}
            for rows, games in self._groups(board):
                fit = scoring.bradley_terry(games)
                shift = statistics.fmean(r["elo"] for r in rows.values()) - statistics.fmean(
                    fit.get(slug, scoring.ELO_START) for slug in rows
                )
                self._bt[board].update(
                    {slug: round(fit.get(slug, scoring.ELO_START) + shift) for slug in rows}
                )
        return self._bt[board]

    def _board_battles(self, board):
        """The judged battles a board counts: all of them, or the board's category.

        A blind battle nobody voted on is left out: its agents' figures would move as soon as
        it ran, and the change would say who was in which lane.
        """
        return [
            b
            for b in self._battles.values()
            if b["finished"]
            and not b.get("unscripted")
            and b.get("status") != "failed"
            and board in ("all", b["task"]["category"])
            and (b["votes"] or self._names_public(b))
        ]

    def _efficiency(self, board):
        """{slug: (steps_per_solve, judge_agreement, votes behind it)} per board (T-414)."""
        runs, agreement = {}, {}
        for battle in self._board_battles(board):
            labels = {p["id"]: p["label"] for p in battle["participants"]}
            votes = [
                (labels.get(v["participant_id"]), battle["winner_label"])
                for v in battle["votes"].values()
            ]
            for p in battle["participants"]:
                runs.setdefault(p["agent"]["slug"], []).append(p)
                agreement.setdefault(p["agent"]["slug"], []).extend(votes)
        return {
            slug: (
                scoring.steps_per_solve(runs.get(slug, [])),
                scoring.judge_agreement(agreement.get(slug, [])),
                len(agreement.get(slug, [])),
            )
            for slug in self._rows[board]
        }

    def matrix(self, category="all"):
        """Pairwise vote record between the board's agents, in leaderboard order (T-414)."""
        with self._lock:
            rows = self._rated(self.leaderboard(category))
            slugs = [r["slug"] for r in rows]
            games = [m for m in self._matches[category] if FIELD not in m[:2]]
            cells = scoring.win_matrix(games, slugs)
            return {
                "category": category,
                "agents": [
                    {k: r[k] for k in ("agent_id", "slug", "display_name", "color")} for r in rows
                ],
                "cells": [[cells[a][b] for b in slugs] for a in slugs],
            }

    def leaderboard(self, category="all", rank_by="elo"):
        with self._lock:
            by_slug = {a["slug"]: a for a in self._agents}
            intervals = self._board_intervals(category)
            efficiency = self._efficiency(category)
            bt = self._board_bt(category)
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
                low, high, best, worst = intervals[slug]
                rows[-1].update(elo_ci_low=low, elo_ci_high=high, rank_low=best, rank_high=worst)
                rows[-1]["quality_per_dollar"] = scoring.quality_per_dollar(
                    row["avg_score"], row["avg_cost_usd"]
                )
                (
                    rows[-1]["steps_per_solve"],
                    rows[-1]["judge_agreement"],
                    rows[-1]["judge_agreement_votes"],
                ) = efficiency[slug]
                rows[-1]["judge_agreement_min_votes"] = scoring.MIN_AGREEMENT_VOTES
                rows[-1]["bt_rating"] = bt[slug]
                if agent.get("recorded"):
                    rows[-1].update(recorded=True, **self._recorded_figures(category, slug))
                    qpd = rows[-1]["avg_cost_usd"]
                    rows[-1]["quality_per_dollar"] = (
                        scoring.quality_per_dollar(rows[-1]["avg_score"], qpd) if qpd else None
                    )
                    if not battles:
                        rows[-1].update(win_rate=None, vote_win_rate=None)
                    if battles < MIN_RANKED_VOTES:
                        rows[-1].update(unranked=True, rank_low=None, rank_high=None)
                        rows[-1].update(recording_summary(self._runs, self._tasks, slug))
            return scoring.sort_rows(rows, rank_by)
