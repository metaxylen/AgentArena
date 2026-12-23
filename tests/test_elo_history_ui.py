"""Elo history on screen (S-09): the chart, the sparklines and the arrival after a vote.

Template and wiring checks pin what the pages need; the pure helpers of elo-history.js run in
Node (skipped where Node is not installed).
"""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

FRONTEND = Path(__file__).resolve().parent.parent / "src" / "frontend"
STATIC = FRONTEND / "static"
needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")


def _read(rel):
    return (STATIC / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


def _functions(js, *names):
    out = []
    for name in names:
        start = js.index(f"  function {name}(")
        out.append(js[start : js.index("\n  }\n", start) + 4])
    return "\n".join(out)


def _node(names, call):
    js = _functions(_read("js/elo-history.js"), *names)
    script = js + f"\nconsole.log(JSON.stringify({call}));\n"
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(out.stdout)


AGENTS = """[
  {slug: "a", elo: 1520, points: [{seq: 0, elo: 1500}, {seq: 4, elo: 1490},
                                  {seq: 5, elo: 1510, battle_id: null},
                                  {seq: 7, elo: 1520, battle_id: 9}]},
  {slug: "b", elo: 1495, points: [{seq: 0, elo: 1500}, {seq: 4, elo: 1505}, {seq: 6, elo: 1503},
                                  {seq: 7, elo: 1495, battle_id: 9}]},
  {slug: "c", elo: 1500, points: [{seq: 0, elo: 1500}, {seq: 4, elo: 1500}]}
]"""


# ---------- pages ----------


def test_leaderboard_has_the_chart_the_trend_column_and_the_banner(client):
    html = client.get("/leaderboard").get_data(as_text=True)
    for needle in ('id="ehChart"', 'id="ehStory"', 'id="ehArrival"', 'class="lb-col-trend"'):
        assert needle in html
    assert html.index("js/elo-history.js") < html.index("js/leaderboard.js")
    assert "css/elo-history.css" in html
    assert 'aria-live="polite"' in html[html.index('id="ehArrival"') - 200 :][:300]


def test_agent_card_has_its_own_history_chart(client):
    html = client.get("/agents/1").get_data(as_text=True)
    assert 'id="agentEloChart"' in html and 'id="agentEloTabs"' in html
    assert html.index("js/elo-history.js") < html.index("js/agent.js")
    js = _read("js/agent.js")
    assert "focus: historySlug" in js
    assert "setupHistory(card.agent.slug)" in js


def test_battle_page_only_leaves_a_flag_after_a_vote():
    js = _read("js/battle.js")
    lines = [line for line in js.split("\n") if "aa-voted-battle" in line]
    assert len(lines) == 1  # the one-line hook, nothing else changed there
    assert "sessionStorage.setItem" in lines[0] and "try" in lines[0]
    assert js.index("showVoted(choice, false);") < js.index("aa-voted-battle")


def test_leaderboard_reads_and_clears_the_arrival():
    js = _read("js/leaderboard.js")
    assert 'const ARRIVAL_KEY = "aa-voted-battle";' in js
    assert "sessionStorage.removeItem(ARRIVAL_KEY)" in js
    assert 'q.delete("from")' in js  # ?from=battle/<id> does not stay in the address
    assert "15 * 60 * 1000" in js  # a stale flag plays nothing


def test_motion_respects_reduced_motion():
    eh = _read("js/elo-history.js")
    assert "prefers-reduced-motion: reduce" in eh
    assert "if (reduceMotion) return;" in eh
    lb = _read("js/leaderboard.js")
    assert "if (EH.reduceMotion || moved) return;" in lb  # rows stay put, deltas still show
    css = _read("css/elo-history.css")
    assert "@media (prefers-reduced-motion: reduce)" in css


def test_chart_is_keyboard_readable_with_a_table_alternative():
    js = _read("js/elo-history.js")
    for needle in (
        "ArrowLeft: -1",
        '"Home"',
        '"End"',
        'setAttribute("aria-live", "polite")',
        "Show the chart as a table",
    ):
        assert needle in js
    assert 'box.setAttribute("role", "img")' in js  # each sparkline names its trend


# ---------- helpers in Node ----------


@needs_node
def test_value_at_reads_the_last_point_at_or_before():
    pts = "[{seq: 2, elo: 10}, {seq: 5, elo: 20}]"
    got = _node(
        ["valueAt"], f"[valueAt({pts}, 1), valueAt({pts}, 2), valueAt({pts}, 4), valueAt({pts}, 9)]"
    )
    assert got == [None, 10, 10, 20]


@needs_node
def test_x_scale_gives_the_votes_their_own_share():
    def at(args, xs):
        return f"(function () {{ var x = makeXScale({args}); return [{xs}]; }})()"

    call = at("40, 0, 50, 0, 1000, 0.4", "x(0), x(40), x(45), x(50)")
    assert _node(["makeXScale"], call) == [0, 400, 700, 1000]
    only_seed = at("40, 0, 40, 0, 1000, 0.4", "x(0), x(20), x(40)")
    assert _node(["makeXScale"], only_seed) == [0, 500, 1000]


@needs_node
def test_labels_are_pushed_apart_inside_the_bounds():
    got = _node(["spreadLabels"], "spreadLabels([100, 104, 106, 300], 16, 0, 310)")
    assert got[3] == 300
    assert sorted(got[:3]) == got[:3]
    assert all(b - a >= 16 for a, b in zip(got[:3], got[1:3], strict=False))
    clamped = _node(["spreadLabels"], "spreadLabels([5, 6], 10, 0, 100)")
    assert clamped[0] >= 0 and clamped[1] - clamped[0] >= 10


@needs_node
def test_overlapping_flags_drop_the_older_one():
    # the newest flag comes first and extends left, the older one extends right: their anchors are
    # far apart while the boxes cross
    got = _node(
        ["keepApart"],
        "[keepApart([[600, 800], [480, 690]], 12), keepApart([[600, 800], [300, 500]], 12)]",
    )
    assert got == [[0], [0, 1]]


@needs_node
def test_nice_ticks_are_round():
    assert _node(["niceTicks"], "niceTicks(1290, 1680, 4)") == [1300, 1400, 1500, 1600]


@needs_node
def test_lead_changes_and_story():
    names = ["valueAt", "leaderAt", "leadChanges", "storyLine"]
    assert _node(names, f"leadChanges({AGENTS}, 4)") == [{"seq": 5, "slug": "a"}]
    pick = "[s.leader.slug, s.margin, s.mover.slug, s.moverDelta, s.votes]"
    story = _node(names, f"(function () {{ var s = storyLine({AGENTS}, 4); return {pick}; }})()")
    assert story == ["a", 20, "a", 30, 3]


@needs_node
def test_arrival_finds_the_vote_and_the_ratings_before_it():
    got = _node(["valueAt", "arrival"], f"arrival({AGENTS}, 9)")
    assert got["seq"] == 7
    assert sorted(got["slugs"]) == ["a", "b"]
    assert got["before"] == {"a": 1510, "b": 1503, "c": 1500}
    assert got["after"] == {"a": 1520, "b": 1495, "c": 1500}
    assert _node(["valueAt", "arrival"], f"arrival({AGENTS}, 99)") is None


@needs_node
def test_rank_order_and_lane_ink():
    assert _node(["rankOrder"], 'rankOrder({a: 1, b: 3, c: 2}, ["a", "b", "c"])') == ["b", "c", "a"]
    names = ["hexRgb", "luminance", "laneInk"]
    dim = _node(names, 'laneInk("#5B6270", true)')
    assert dim != "#5B6270" and _node(names, f'luminance("{dim}")') >= 0.16
    assert _node(names, 'laneInk("#2F6BFF", true)') == "#2F6BFF"
    pale = _node(names, 'laneInk("#B0B6C2", false)')
    assert _node(names, f'luminance("{pale}")') <= 0.3
