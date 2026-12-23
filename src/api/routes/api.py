"""JSON routes and the Server-Sent-Events battle stream (PLAN.md sections 8 and 9.3)."""

import json
import math
import time

from flask import (
    Blueprint,
    Response,
    current_app,
    jsonify,
    request,
    session,
    stream_with_context,
)

from .. import error_response
from ..demo_store import (
    CATEGORIES,
    DIFFICULTIES,
    LEADERBOARD_CATEGORIES,
    MODES,
    VISITOR_CATEGORIES,
    is_id,
)
from ..errors import is_text
from ..services import export
from ..services.scoring import RANK_KEYS
from .auth import current_user

api = Blueprint("api", __name__, url_prefix="/api")


def store():
    return current_app.config["STORE"]


def visitor():
    """The visitor id that `before_request` put in the session cookie (T-208)."""
    return session["sid"]


@api.get("/health")
def health():
    return jsonify({"status": "ok"})


@api.get("/tasks")
def tasks():
    category = request.args.get("category")
    if category is not None and category not in CATEGORIES:
        return error_response(
            400, "bad_request", f"category must be one of {', '.join(CATEGORIES)}"
        )
    return jsonify({"tasks": store().tasks(category)})


# what a visitor's task may hold (S-03); the store adds the judge-only check
TITLE_CHARS = (4, 80)
PROMPT_CHARS = (20, 1500)


def _text(body, key, limits):
    """The trimmed string `body[key]` when its length is within `limits`, else None."""
    value = body.get(key)
    if not isinstance(value, str) or not is_text(value):
        return None
    value = value.strip()
    return value if limits[0] <= len(value) <= limits[1] else None


@api.post("/tasks")
def submit_task():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return error_response(400, "bad_request", "JSON object expected")
    title = _text(body, "title", TITLE_CHARS)
    if title is None:
        return error_response(
            400, "bad_request", f"title must be {TITLE_CHARS[0]} to {TITLE_CHARS[1]} characters"
        )
    prompt = _text(body, "prompt", PROMPT_CHARS)
    if prompt is None:
        return error_response(
            400, "bad_request", f"prompt must be {PROMPT_CHARS[0]} to {PROMPT_CHARS[1]} characters"
        )
    category = body.get("category")
    if category not in VISITOR_CATEGORIES:
        return error_response(
            400, "bad_request", f"category must be one of {', '.join(VISITOR_CATEGORIES)}"
        )
    difficulty = body.get("difficulty", "medium")
    if difficulty not in DIFFICULTIES:
        return error_response(
            400, "bad_request", f"difficulty must be one of {', '.join(DIFFICULTIES)}"
        )
    fields = {"title": title, "prompt": prompt, "category": category, "difficulty": difficulty}
    return jsonify({"task": store().submit_task(fields, visitor())}), 201


@api.get("/tasks/<int:task_id>")
def task(task_id):
    found = store().task(task_id)
    if found is None:
        return error_response(404, "not_found", f"Task {task_id} does not exist")
    return jsonify({"task": found})


@api.get("/agents")
def agents():
    return jsonify({"agents": store().agents()})


@api.get("/agents/<int:agent_id>")
def agent_card(agent_id):
    found = store().agent_card(agent_id, visitor())
    if found is None:
        return error_response(404, "not_found", f"Agent {agent_id} does not exist")
    return jsonify(found)


@api.get("/leaderboard")
def leaderboard():
    category = request.args.get("category", "all")
    if category not in LEADERBOARD_CATEGORIES:
        return error_response(
            400, "bad_request", f"category must be one of {', '.join(LEADERBOARD_CATEGORIES)}"
        )
    rank_by = request.args.get("rank_by", "elo")
    if rank_by not in RANK_KEYS:
        return error_response(400, "bad_request", f"rank_by must be one of {', '.join(RANK_KEYS)}")
    return jsonify({"rank_by": rank_by, "rows": store().leaderboard(category, rank_by)})


def _csv_download(text, name):
    """A CSV export as a download (S-12): never cached, the file name carries the date."""
    filename = f"agentarena-{name}-{time.strftime('%Y-%m-%d', time.gmtime())}.csv"
    return Response(
        text,
        mimetype="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@api.get("/leaderboard.csv")
def leaderboard_csv():
    """The board as `GET /api/leaderboard` shows it, as a spreadsheet file (S-12)."""
    category = request.args.get("category", "all")
    if category not in LEADERBOARD_CATEGORIES:
        return error_response(
            400, "bad_request", f"category must be one of {', '.join(LEADERBOARD_CATEGORIES)}"
        )
    rank_by = request.args.get("rank_by", "elo")
    if rank_by not in RANK_KEYS:
        return error_response(400, "bad_request", f"rank_by must be one of {', '.join(RANK_KEYS)}")
    rows = store().leaderboard(category, rank_by)
    return _csv_download(export.leaderboard_csv(rows), f"leaderboard-{category}-{rank_by}")


@api.get("/votes.csv")
def votes_csv():
    """Human votes as a spreadsheet file (S-12), only those whose names this visitor may see.

    `X-Votes-Hidden` says how many votes were left out because their battles are still blind
    to this visitor, so a short file is not mistaken for a quiet arena.
    """
    category = request.args.get("category", "all")
    if category != "all" and category not in CATEGORIES:
        return error_response(
            400, "bad_request", f"category must be all or one of {', '.join(CATEGORIES)}"
        )
    log = store().vote_log(visitor(), None if category == "all" else category)
    response = _csv_download(export.votes_csv(log["votes"]), f"votes-{category}")
    response.headers["X-Votes-Hidden"] = str(log["hidden"])
    return response


@api.get("/leaderboard/matrix")
def leaderboard_matrix():
    category = request.args.get("category", "all")
    if category not in LEADERBOARD_CATEGORIES:
        return error_response(
            400, "bad_request", f"category must be one of {', '.join(LEADERBOARD_CATEGORIES)}"
        )
    return jsonify(store().matrix(category))


@api.get("/leaderboard/history")
def leaderboard_history():
    """Elo points per agent over time (S-09); battle ids only for the visitor's own votes."""
    category = request.args.get("category", "all")
    if category not in LEADERBOARD_CATEGORIES:
        return error_response(
            400, "bad_request", f"category must be one of {', '.join(LEADERBOARD_CATEGORIES)}"
        )
    return jsonify(store().elo_history(category, visitor()))


@api.get("/arena-reference")
def arena_reference():
    return jsonify(store().arena_reference)


@api.get("/battles")
def latest_battles():
    return jsonify({"battles": store().latest(visitor())})


HISTORY_STATUSES = ("finished", "pending", "all")
MAX_HISTORY_LIMIT = 100


@api.get("/battles/history")
def battle_history():
    args = request.args
    status = args.get("status", "finished")
    if status not in HISTORY_STATUSES:
        return error_response(
            400, "bad_request", f"status must be one of {', '.join(HISTORY_STATUSES)}"
        )
    category = args.get("category") or None
    if category is not None and category not in CATEGORIES:
        return error_response(
            400, "bad_request", f"category must be one of {', '.join(CATEGORIES)}"
        )
    try:
        limit, offset = int(args.get("limit", 20)), int(args.get("offset", 0))
    except ValueError:
        return error_response(400, "bad_request", "limit and offset must be whole numbers")
    if not 1 <= limit <= MAX_HISTORY_LIMIT or offset < 0:
        return error_response(
            400, "bad_request", f"limit must be 1 to {MAX_HISTORY_LIMIT}, offset 0 or more"
        )
    return jsonify(store().history(visitor(), status, category, limit, offset))


@api.post("/battles")
def create_battle():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return error_response(400, "bad_request", "JSON object expected")
    task_id = body.get("task_id")
    if not is_id(task_id):
        return error_response(400, "bad_request", "task_id must be a task id")
    mode = body.get("mode", "blind")
    if mode not in MODES:
        return error_response(400, "bad_request", f"mode must be one of {', '.join(MODES)}")
    battle_id = store().create_battle(
        task_id, body.get("agent_ids"), visitor(), mode, created_by=current_user()
    )
    if store().engine == "real":  # the real engine fills the battle in its own threads (T-303)
        current_app.config["BATTLE_RUNNER"](battle_id, store())
    return jsonify({"battle_id": battle_id}), 201


@api.get("/battles/<int:battle_id>")
def battle(battle_id):
    state = store().battle(battle_id, visitor())
    if state is None:
        return error_response(404, "not_found", f"Battle {battle_id} does not exist")
    return jsonify(state)


@api.post("/battles/<int:battle_id>/vote")
@api.post("/battles/<int:battle_id>/votes")  # the plural form is the one in PLAN.md section 8
def vote(battle_id):
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return error_response(400, "bad_request", "JSON object expected")
    if "participant_id" not in body:
        return error_response(400, "bad_request", "participant_id is required (null for a tie)")
    participant_id = body["participant_id"]
    if participant_id is not None and not is_id(participant_id):
        return error_response(400, "bad_request", "participant_id must be an id or null")
    return jsonify({"reveal": store().vote(battle_id, participant_id, visitor())}), 201


def sse(event_id, event):
    payload = {k: v for k, v in event.items() if k != "type"}
    return f"id: {event_id}\nevent: {event['type']}\ndata: {json.dumps(payload)}\n\n"


@api.get("/battles/<int:battle_id>/stream")
def stream(battle_id):
    events = store().events(battle_id)
    if events is None:
        return error_response(404, "not_found", f"Battle {battle_id} does not exist")
    try:
        start = int(request.headers.get("Last-Event-ID", -1)) + 1
        start = min(max(start, 0), len(events))  # an odd id replays from the start or nothing
        raw_speed = float(request.args.get("speed", 1))
        if not math.isfinite(raw_speed):
            raise ValueError("speed must be finite")
        speed = max(0.25, raw_speed)
    except ValueError:
        return error_response(400, "bad_request", "Last-Event-ID and speed must be numbers")
    if store().is_live(battle_id):
        return _event_stream(live_events(battle_id, start))
    elapsed, speed = store().start_race(battle_id, speed, request.args.get("resume") == "1")
    scale = store().pace(battle_id) / speed

    @stream_with_context
    def generate():
        # the agent clock (`duration_ms`) paces the replay, stretched so a reader can follow
        clock = events[start - 1]["duration_ms"] if start > 0 else 0
        clock = max(clock, elapsed)  # a resumed race: what already happened goes out at once
        for event_id in range(start, len(events)):
            event = events[event_id]
            wait = (event["duration_ms"] - clock) * scale / 1000
            if wait > 0:
                time.sleep(wait)
            clock = max(clock, event["duration_ms"])
            if event["type"] == "battle_started":
                event = {**event, "time_scale": scale}
                if elapsed:  # where the race is now; the page sets its clock from this
                    event["elapsed_ms"] = elapsed
            if event["type"] == "judge_result":
                # votable from the verdict on, even if the client leaves before the last event
                store().mark_finished(battle_id)
            yield sse(event_id, event)

    return _event_stream(generate())


def live_events(battle_id, start, poll_s=0.1):
    """A real battle's events as the engine appends them, until `battle_finished` or a
    quiet period of LIVE_STREAM_TIMEOUT_S (T-303). No pacing: they arrive in real time."""
    app = current_app._get_current_object()
    timeout = app.config["LIVE_STREAM_TIMEOUT_S"]

    @stream_with_context
    def generate():
        sent, quiet_since = start, time.monotonic()
        while time.monotonic() - quiet_since < timeout:
            events = store().events(battle_id)
            if sent >= len(events) and events and events[-1]["type"] == "battle_finished":
                return  # a reconnect after the end: nothing left to send
            for event_id in range(sent, len(events)):
                event = events[event_id]
                if event["type"] == "battle_started":
                    event = {**event, "time_scale": 1}
                yield sse(event_id, event)
                if event["type"] == "battle_finished":
                    return
            if len(events) > sent:
                sent, quiet_since = len(events), time.monotonic()
            time.sleep(poll_s)

    return generate()


def _event_stream(body):
    return Response(
        body,
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
