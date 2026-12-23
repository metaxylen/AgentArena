"""Race control redesign (T-508): the pieces of the new pages that carry behaviour.

The pages are plain JS, so most checks pin the lines that matter. The score split on the
battle page is also run in Node against real streamed battles, so it has to agree with
scoring.py; that test is skipped where Node is not installed.
"""

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.demo_helpers import make_battle, read_stream

STATIC = Path(__file__).resolve().parent.parent / "src" / "frontend" / "static"


def _read(rel):
    return (STATIC / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


# ---------- fonts ----------


def test_fonts_are_vendored_small_and_licensed():
    fonts = STATIC / "fonts"
    woff2 = sorted(fonts.glob("*.woff2"))
    assert woff2, "no vendored fonts"
    assert sum(f.stat().st_size for f in woff2) < 250 * 1024
    for family in ("barlow-condensed", "inter", "jetbrains-mono"):
        assert any(f.name.startswith(family) for f in woff2)
        assert (fonts / f"OFL-{family}.txt").is_file()


def test_every_font_face_swaps_and_loads_locally():
    css = _read("css/main.css")
    faces = re.findall(r"@font-face\s*\{(.*?)\}", css, re.S)
    assert len(faces) >= 5
    for face in faces:
        assert "font-display: swap" in face
        assert 'url("../fonts/' in face


def test_dark_is_the_default_theme():
    assert 'return saved() || "dark";' in _read("js/theme.js")


# ---------- battle ----------


def test_vote_bar_docks_until_the_vote(client):
    html = client.get(f"/battle/{make_battle(client)}").get_data(as_text=True)
    assert 'id="voteDock" class="vote-dock d-none"' in html
    css = _read("css/battle.css")
    dock = css[css.index(".vote-dock {") :]
    assert "position: sticky" in dock[: dock.index("}")]
    # after the vote the bar stays on the edge with the verdict; with nothing to vote on
    # (side by side) it does not cover the answers on a phone
    side = css[css.index(".vote-dock.is-side {") :]
    assert "position: static" in side[: side.index("}")]
    js = _read("js/battle.js")
    assert 'if (dock) dock.classList.add("is-done");' in js


def test_step_animation_moves_without_fading():
    css = _read("css/battle.css")
    frames = css[css.index("@keyframes stepSlideIn") :]
    assert "opacity" not in frames[: frames.index("}\n}")]


def test_elo_change_comes_from_the_vote_answer():
    js = _read("js/battle.js")
    cast = js[js.index("function castVote") :]
    assert cast.index('"/vote"') < cast.index("change: r.elo_change")
    assert "showVoted(choice, false);" in cast
    assert 'elo.id = "eloDelta-" + label;' in js


def test_a_finished_battle_shows_its_result_at_once():
    js = _read("js/battle.js")
    assert 'instant = state.battle.status === "finished";' in js
    assert "var speed = instant ? 1000 : speedMultiplier;" in js
    start = js[js.index("  function startStream()") : js.index("  function openStream()")]
    # no start lights for a battle that is already over
    assert start.index("if (instant) {") < start.index("bc.startLights(")


def test_winner_mark_is_labelled():
    js = _read("js/battle.js")
    crown = js[js.index("function crownSvg") :]
    assert 'svg.setAttribute("aria-label", "Winner");' in crown[:600]


def _lane_states(events):
    """Lane label -> what battle.js keeps in laneState, built from the stream like the page."""
    lanes = {}
    for ev in events:
        data = ev["data"]
        label = data.get("participant_label")
        if not label:
            continue
        st = lanes.setdefault(label, {"status": "Waiting", "durationMs": 0, "cost": 0})
        if data.get("cost_usd") is not None:
            st["cost"] = max(st["cost"], data["cost_usd"])
        if ev["type"] == "agent_finished":
            st["status"] = "Step limit" if data.get("status") == "limit" else "Done"
            st["durationMs"] = data.get("duration_ms") or st["durationMs"]
        elif ev["type"] == "agent_error":
            st["status"] = "Error"
            st["durationMs"] = data.get("duration_ms") or st["durationMs"]
    return lanes


def _function_source(js, name):
    start = js.index(f"  function {name}(")
    return js[start : js.index("\n  }\n", start) + 4]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")
@pytest.mark.parametrize("task_id", [1, 2, 4, 9, 11, 13])
def test_score_split_matches_the_server(client, task_id):
    battle = make_battle(client, task_id=task_id, agent_ids=(1, 2, 3, 4))
    events = read_stream(client, battle)
    judge = next(e["data"] for e in events if e["type"] == "judge_result")
    verdicts = {
        v["label"]: {
            "score": v["final_score"],
            "passed": v["check_passed"],
            "judgeScore": v["judge_score"],
        }
        for v in judge["verdicts"]
    }
    lanes = _lane_states(events)
    script = (
        f"var labels = {json.dumps(sorted(lanes))};\n"
        f"var laneState = {json.dumps(lanes)};\n"
        + _function_source(_read("js/battle.js"), "scoreBreakdown")
        + f"\nconsole.log(JSON.stringify(scoreBreakdown({json.dumps(verdicts)})));\n"
    )
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    parts = json.loads(out.stdout)
    for label, v in verdicts.items():
        p = parts[label]
        assert p is not None, f"lane {label} split did not add up to {v['score']}"
        assert abs(p["correct"] + p["speed"] + p["cost"] - v["score"]) <= 0.3
        assert 0 <= p["speed"] <= 15 and 0 <= p["cost"] <= 15 and 0 <= p["correct"] <= 70


# ---------- arena, leaderboard, home, tasks ----------


def test_arena_filters_by_search_and_fills_four_lanes():
    js = _read("js/arena.js")
    assert "function matches(task)" in js
    assert 'var LETTERS = ["A", "B", "C", "D"];' in js
    assert "Grid full: free a lane first" in js


def test_leaderboard_remembers_places_for_the_arrows():
    js = _read("js/leaderboard.js")
    assert 'const MOVES_KEY = "aa-lb-ranks";' in js
    # read once per category and ranking, so a re-sort on the same visit keeps the arrows
    assert "if (!(boardKey() in baseRanks))" in js
    assert '"Leader"' in js


def test_home_preview_replays_a_real_battle_with_a_fallback():
    js = _read("js/home.js")
    assert 'new EventSource("/api/battles/" + meta.battle.id + "/stream?speed=' in js
    # a dropped stream falls back to the saved result, never to an invented race
    assert "if (pv.source) showFinished(meta);" in js
    assert "var SCRIPT" not in js
    assert "if (reduced)" in js


def test_tasks_page_lists_rows_and_links_to_the_arena(client):
    html = client.get("/tasks").get_data(as_text=True)
    assert "css/tasks.css" in html and 'id="taskFilterGroup"' in html
    js = _read("js/tasks.js")
    assert 'link.href = "/arena?task=" + encodeURIComponent(task.id);' in js


def test_no_banned_decoration_in_the_stylesheets():
    for css in sorted((STATIC / "css").glob("*.css")):
        text = css.read_text(encoding="utf-8")
        assert "backdrop-filter" not in text, css.name
        assert not re.search(r"linear-gradient\([^)]*(purple|#7c3aed|#8b5cf6)", text), css.name
