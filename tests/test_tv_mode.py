"""Arena TV (S-11): the self-running presentation loop at /tv.

The page script is plain JS, so most checks pin the wiring that matters; the pure helpers
(battle pick, race pace, event timing, featured rivalry, ticker, scene order) also run in
Node against real API data. Those tests are skipped where Node is not installed.
"""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.demo_helpers import make_battle, read_stream

FRONTEND = Path(__file__).resolve().parent.parent / "src" / "frontend"
STATIC = FRONTEND / "static"

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")

SEEDED = (
    "var seed = 11;\n"
    "function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }\n"
)


def _read(rel):
    return (STATIC / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


def _function_source(js, name):
    start = js.index(f"  function {name}(")
    return js[start : js.index("\n  }\n", start) + 4]


def _node(js, call):
    script = js + f"\nconsole.log(JSON.stringify({call}));\n"
    out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def _helpers(*names):
    js = _read("js/tv.js")
    prelude = 'var ORDER = ["battle", "results", "standings", "h2h"];\n'
    return prelude + "\n".join(_function_source(js, n) for n in names)


# ---------- page ----------


def test_tv_page_has_the_stage_scenes_bug_ticker_wipe_and_hint(client):
    resp = client.get("/tv")
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    for needle in (
        'id="tvRoot"',
        'id="tvStage"',
        'id="tvOnAir"',
        'id="tvClock"',
        'id="tvBattleNo"',
        'id="tvSceneBattle"',
        'id="tvSceneResults"',
        'id="tvSceneStandings"',
        'id="tvSceneH2H"',
        'id="tvTickerTrack"',
        'id="tvWipe"',
        'id="tvHint"',
        # the ids battle-broadcast.js stages the race into
        'id="raceBarTracks"',
        'id="bcLowerThirds"',
        'id="liveAnnouncer"',
        "css/tv.css",
    ):
        assert needle in html, needle
    # the brand in the corner bug, and the four keys in the hint
    assert ">Live<" in html
    for key in ("Space", "N", "F", "Esc"):
        assert f"<kbd>{key}</kbd>" in html, key


def test_tv_reuses_the_broadcast_and_chart_modules_in_order(client):
    html = client.get("/tv").get_data(as_text=True)
    order = [
        html.index("js/main.js"),
        html.index("js/battle-broadcast.js"),
        html.index("js/elo-history.js"),
        html.index("js/tv.js"),
    ]
    assert order == sorted(order)
    tv = _read("js/tv.js")
    # the race, the verdict, the name turn and the chart come from the shared modules
    for call in (
        "bc.startLights(",
        "bc.race(",
        "bc.verdict(",
        "bc.flip(",
        "eh.chart(",
        "eh.sparkline(",
    ):
        assert call in tv, call
    # no copy of the broadcast module was pasted in
    assert "function startLights(" not in tv


def test_footer_and_about_link_to_arena_tv(client):
    for page in ("/", "/about"):
        html = client.get(page).get_data(as_text=True)
        assert 'href="/tv"' in html, page
    about = client.get("/about").get_data(as_text=True)
    assert "never touch the Elo" in about


def test_tv_battles_are_side_by_side_and_replays_stay_side_by_side():
    tv = _read("js/tv.js")
    assert 'mode: "side"' in tv
    # the history fallback only replays side-by-side battles
    assert 'b.mode === "side"' in tv


def test_tv_respects_reduced_motion_and_pauses_every_animation():
    tv = _read("js/tv.js")
    assert 'matchMedia("(prefers-reduced-motion: reduce)")' in tv
    # a wipe becomes a cut, and the ticker stands still
    assert "if (reduced || !band.animate" in tv
    assert 'track.classList.add("is-static")' in tv
    css = _read("css/tv.css")
    assert "@media (prefers-reduced-motion: reduce)" in css
    assert ".tv-root.is-paused *" in css and "animation-play-state: paused" in css


def test_tv_keys_space_n_f_and_escape():
    tv = _read("js/tv.js")
    start = tv.index('window.addEventListener("keydown"')
    handler = tv[start : tv.index("}, true);", start)]
    assert 'k === " "' in handler and "setPaused(!paused)" in handler
    assert 'k === "n"' in handler and "token.cancel()" in handler
    assert 'k === "f"' in handler and "toggleFullscreen()" in handler
    assert 'k === "Escape"' in handler
    # captured on window, so the verdict board's own keys never see them
    assert "e.stopImmediatePropagation()" in handler


def test_a_tv_battle_takes_no_vote_and_leaves_the_elo_alone(client):
    before = {r["slug"]: r["elo"] for r in client.get("/api/leaderboard").get_json()["rows"]}
    resp = client.post(
        "/api/battles", json={"task_id": 1, "agent_ids": [1, 2, 3, 4], "mode": "side"}
    )
    assert resp.status_code == 201
    battle_id = resp.get_json()["battle_id"]
    read_stream(client, battle_id)
    parts = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    vote = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": parts[0]["id"]})
    assert vote.status_code == 409
    after = {r["slug"]: r["elo"] for r in client.get("/api/leaderboard").get_json()["rows"]}
    assert after == before


# ---------- pure helpers in Node ----------


@needs_node
def test_next_scene_loops_through_the_four_segments():
    got = _node(
        _helpers("nextScene"),
        '["battle","results","standings","h2h"].map(nextScene)',
    )
    assert got == ["results", "standings", "h2h", "battle"]


@needs_node
def test_pick_battle_takes_a_curated_task_and_four_distinct_enabled_agents(client):
    tasks = client.get("/api/tasks").get_json()
    agents = client.get("/api/agents").get_json()
    tasks = tasks.get("tasks", tasks) if isinstance(tasks, dict) else tasks
    agents = agents.get("agents", agents) if isinstance(agents, dict) else agents
    visitor = {"id": 999, "title": "Mine", "submitted": True}
    picks = _node(
        SEEDED + _helpers("pickBattle"),
        f"Array.from({{length: 30}}, function () {{ return pickBattle("
        f"{json.dumps(tasks + [visitor])}, {json.dumps(agents)}, 1, rnd); }})",
    )
    enabled = {a["id"] for a in agents if a.get("enabled", True)}
    for p in picks:
        ids = [a["id"] for a in p["agents"]]
        assert len(ids) == 4 and len(set(ids)) == 4
        assert set(ids) <= enabled
        assert p["task"]["id"] not in (1, 999)
    # lanes are shuffled, not always the same four
    assert len({tuple(a["id"] for a in p["agents"]) for p in picks}) > 1


@needs_node
def test_pick_battle_gives_up_without_agents_or_curated_tasks():
    got = _node(
        _helpers("pickBattle"),
        "[pickBattle([{id:1, submitted:true}], [{id:1},{id:2}], null),"
        " pickBattle([{id:1}], [{id:1}], null),"
        " pickBattle([{id:4}], [{id:1},{id:2}], 4).task.id]",
    )
    assert got == [None, None, 4]


@needs_node
def test_race_pace_stretches_a_quick_race_and_keeps_limits():
    got = _node(
        _helpers("racePace"),
        '[racePace([{type:"agent_finished", duration_ms: 3000}], 15000),'
        ' racePace([{type:"agent_finished", duration_ms: 1000}], 15000),'
        ' racePace([{type:"agent_error", duration_ms: 60000}], 15000),'
        ' racePace([{type:"agent_step"}], 15000)]',
    )
    assert got == [5, 8, 0.5, 1]


@needs_node
def test_event_times_follow_the_agent_clock_then_fixed_judge_beats(client):
    battle_id = make_battle(client, task_id=2, agent_ids=(1, 2, 3, 4))
    events = [dict(e["data"], type=e["type"]) for e in read_stream(client, battle_id)]
    times = _node(_helpers("eventTimes"), f"eventTimes({json.dumps(events)}, 2)")
    assert len(times) == len(events)
    assert times == sorted(times)
    by_type = {e["type"]: t for e, t in zip(events, times, strict=True)}
    finishes = [t for e, t in zip(events, times, strict=True) if e["type"] == "agent_finished"]
    assert by_type["judging_started"] == max(finishes) + 700
    assert by_type["judge_result"] == by_type["judging_started"] + 1100
    assert by_type["battle_finished"] == by_type["judge_result"] + 150


@needs_node
def test_featured_rivalry_picks_the_most_played_pair_then_the_closest():
    matrix = {
        "agents": [{"slug": "a"}, {"slug": "b"}, {"slug": "c"}, {"slug": "d"}],
        "cells": [
            [
                None,
                {"wins": 3, "losses": 0, "ties": 0, "games": 3},
                {"wins": 2, "losses": 1, "ties": 0, "games": 3},
                {"wins": 9, "losses": 0, "ties": 0, "games": 9},
            ],
            [None, None, {"wins": 0, "losses": 0, "ties": 0, "games": 0}, None],
            [None, None, None, None],
            [None, None, None, None],
        ],
    }
    best = _node(_helpers("featuredRivalry"), f"featuredRivalry({json.dumps(matrix)}, 3)")
    # d is outside the top three; a-b and a-c met three times each, a-c is the closer one
    assert best["a"]["slug"] == "a" and best["b"]["slug"] == "c"
    assert (best["aWins"], best["bWins"], best["games"]) == (2, 1, 3)
    none = _node(_helpers("featuredRivalry"), "featuredRivalry({agents: [], cells: []}, 5)")
    assert none is None


@needs_node
def test_featured_rivalry_reads_the_real_matrix(client):
    matrix = client.get("/api/leaderboard/matrix").get_json()
    best = _node(_helpers("featuredRivalry"), f"featuredRivalry({json.dumps(matrix)}, 5)")
    if best is not None:
        top = [a["slug"] for a in matrix["agents"][:5]]
        assert best["a"]["slug"] in top and best["b"]["slug"] in top
        assert best["games"] >= 1


@needs_node
def test_ticker_items_from_the_real_stats_and_board(client):
    stats = client.get("/api/stats").get_json()
    rows = client.get("/api/leaderboard").get_json()["rows"]
    items = _node(_helpers("tickerItems"), f"tickerItems({json.dumps(stats)}, {json.dumps(rows)})")
    labels = [label for label, _ in items]
    assert labels[0] == "Leader"
    assert labels[-1] == "Arena TV"
    assert "no votes" in items[-1][1]
    assert rows[0]["display_name"] in items[0][1]
    empty = _node(_helpers("tickerItems"), "tickerItems(null, null)")
    assert empty == [["Arena TV", "exhibition battles, no votes, the Elo does not move"]]


@needs_node
def test_wall_clock_pads_hours_minutes_and_seconds():
    got = _node(_helpers("wallClock"), "wallClock(new Date(2026, 0, 1, 9, 5, 7))")
    assert got == "09:05:07"
