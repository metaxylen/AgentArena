"""Home page: quick battle, the race tower replay, standings and latest battles (S-08, T-515).

The page script is plain JS, so most checks pin the lines that matter; the pure helpers
(quick battle pick, closest rivalry, running order, race clock) also run in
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


def _read(rel):
    return (STATIC / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


def _function_source(js, name):
    start = js.index(f"  function {name}(")
    return js[start : js.index("\n  }\n", start) + 4]


def _node(js, call):
    script = js + f"\nconsole.log(JSON.stringify({call}));\n"
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(out.stdout)


def _helpers(*names):
    js = _read("js/home.js")
    return "\n".join(_function_source(js, n) for n in names)


# a seeded random source, so the Node runs are repeatable
SEEDED = (
    "var seed = 7;\n"
    "function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }\n"
)


# ---------- page ----------


def test_home_has_the_quick_battle_replay_standings_and_latest(client):
    html = client.get("/").get_data(as_text=True)
    for needle in (
        'id="quickBattle"',
        'id="pvRace"',
        'id="pvClock"',
        'id="podium"',
        'id="rivalLine"',
        'id="latestBattlesList"',
        "css/home-wow.css",
    ):
        assert needle in html, needle
    # one action: the ticker and the panels that repeated the standings are gone
    for gone in ('id="ticker"', 'id="champCard"', 'id="pvLanes"', "home-how"):
        assert gone not in html, gone
    # the grid draw is a modal dialog with a live status line and a way out
    assert 'id="qbOverlay" class="qb-overlay" role="dialog" aria-modal="true"' in html
    assert 'id="qbStatus"' in html and 'aria-live="polite"' in html
    assert 'id="qbSkip"' in html
    # the full arena is still one click away
    assert 'href="/arena"' in html


def test_quick_battle_posts_a_blind_battle_and_opens_it():
    js = _read("js/home.js")
    assert 'api.fetchJson("/api/battles", {' in js
    assert 'mode: "blind"' in js
    assert 'qb.target = "/battle/" + body.battle_id;' in js
    # a failed start (429 rate limit, network) closes the overlay and says why
    assert 'api.showToast(err.message || "Could not start the battle.", "danger");' in js
    # skippable from the keyboard; Q starts one unless the visitor is typing
    assert 'if (e.key === "Escape")' in js
    assert "/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)" in js
    # back from the battle restores the page through the bfcache: reset the overlay
    assert "if (e.persisted) { qbReset(); loadAll(); }" in js


def test_a_slow_server_does_not_trap_the_visitor_in_the_draw():
    js = _read("js/home.js")
    assert 'qbSet("qbSkipText", "Cancel")' in js
    # the late answer of a cancelled draw must not navigate
    assert "if (run !== qb.run || !body) return;" in js


def test_the_grid_draw_is_opaque_from_the_first_frame():
    css = _read("css/home-wow.css")
    overlay = css[css.index(".qb-overlay {") :]
    overlay = overlay[: overlay.index("}")]
    assert "background: var(--bg);" in overlay
    assert "opacity" not in overlay and "transition" not in overlay


def test_motion_has_a_static_equivalent():
    js = _read("js/home.js")
    assert "if (reduced) showFinished(meta);" in js
    assert "if (reduced) { qb.ready = true;" in js
    css = _read("css/home-wow.css")
    reduced = css[css.index("@media (prefers-reduced-motion: reduce)") :]
    for selector in (".qb-card", ".qb-slot", ".rs-row", ".rs-car"):
        assert selector in reduced, selector
    # the replay plays once, and one button skips it or plays it again (WCAG 2.2.2)
    assert '"Skip to the result"' in js and '"Play the replay again"' in js


# ---------- helpers in Node ----------


@needs_node
def test_quick_battle_picks_four_different_enabled_agents(client):
    tasks = client.get("/api/tasks").get_json()["tasks"]
    agents = client.get("/api/agents").get_json()["agents"]
    named = [a for a in agents if a["enabled"] and a["provider"] != "mock"]
    assert len(named) >= 4
    js = SEEDED + _helpers("pickQuickBattle")
    picks = _node(
        js,
        f"[0,1,2,3,4,5].map(function () {{ var p = pickQuickBattle({json.dumps(tasks)}, "
        f"{json.dumps(agents)}, [], rnd); return [p.task.id, p.agents.map(function (a) "
        "{ return a.id; }), p.poolSize]; })",
    )
    for task_id, agent_ids, pool in picks:
        assert len(agent_ids) == min(4, len(named))
        assert len(set(agent_ids)) == len(agent_ids)
        assert set(agent_ids) <= {a["id"] for a in named}  # no mock agent in the draw
        assert pool == len(named)
        assert task_id in {t["id"] for t in tasks if t["check_type"] != "judge_only"}
    # the lanes are shuffled, not always the first four agents
    assert len({tuple(p[1]) for p in picks}) > 1


@needs_node
def test_quick_battle_skips_recent_and_visitor_tasks():
    tasks = [{"id": i, "title": f"T{i}"} for i in (1, 2, 3)]
    tasks.append({"id": 4, "title": "T4", "submitted": True})
    agents = [{"id": i, "enabled": i != 2} for i in (1, 2, 3, 4)]
    js = SEEDED + _helpers("pickQuickBattle")
    fresh = _node(
        js,
        f"[0,1,2,3,4,5,6,7].map(function () {{ return pickQuickBattle({json.dumps(tasks)}, "
        f"{json.dumps(agents)}, [1, 2], rnd).task.id; }})",
    )
    assert set(fresh) == {3}
    pick = _node(js, f"pickQuickBattle({json.dumps(tasks)}, {json.dumps(agents)}, [], rnd)")
    assert sorted(a["id"] for a in pick["agents"]) == [1, 3, 4]  # the disabled one stays out
    # every task recent: still picks one; too few agents: no battle
    assert _node(
        js,
        f"pickQuickBattle({json.dumps(tasks)}, {json.dumps(agents)}, [1,2,3], rnd).task.id",
    ) in (1, 2, 3)
    assert (
        _node(js, f'pickQuickBattle({json.dumps(tasks)}, [{{"id": 1, "enabled": true}}], [], rnd)')
        is None
    )


@needs_node
def test_a_quick_battle_pick_is_accepted_by_the_api(client):
    tasks = client.get("/api/tasks").get_json()["tasks"]
    agents = client.get("/api/agents").get_json()["agents"]
    js = SEEDED + _helpers("pickQuickBattle")
    pick = _node(js, f"pickQuickBattle({json.dumps(tasks)}, {json.dumps(agents)}, [], rnd)")
    resp = client.post(
        "/api/battles",
        json={
            "task_id": pick["task"]["id"],
            "agent_ids": [a["id"] for a in pick["agents"]],
            "mode": "blind",
        },
    )
    assert resp.status_code == 201
    state = client.get(f"/api/battles/{resp.get_json()['battle_id']}").get_json()
    assert len(state["participants"]) == 4
    assert state["battle"]["mode"] == "blind"


@needs_node
def test_closest_rivalry_prefers_an_even_record_over_more_meetings():
    agents = [{"agent_id": i, "display_name": n} for i, n in ((1, "A"), (2, "B"), (3, "C"))]

    def cell(w, lost, t=0):
        return {"games": w + lost + t, "wins": w, "losses": lost, "ties": t}

    cells = [
        [None, cell(4, 1), cell(2, 2)],
        [cell(1, 4), None, cell(1, 0)],
        [cell(2, 2), cell(0, 1), None],
    ]
    js = _helpers("closestRivalry")
    best = _node(js, f"closestRivalry({json.dumps({'agents': agents, 'cells': cells})})")
    assert (best["a"]["display_name"], best["b"]["display_name"]) == ("A", "C")
    assert (best["aWins"], best["bWins"], best["games"]) == (2, 2, 4)
    # a single even meeting loses to pairs that met more than once
    cells[1][2] = cells[2][1] = cell(0, 0, 1)
    best = _node(js, f"closestRivalry({json.dumps({'agents': agents, 'cells': cells})})")
    assert best["games"] == 4
    assert _node(js, "closestRivalry({agents: [], cells: []})") is None
    assert _node(js, "closestRivalry(null)") is None


@needs_node
def test_closest_rivalry_reads_the_real_matrix(client):
    battle_id = make_battle(client, agent_ids=(1, 2))
    read_stream(client, battle_id)
    pick = client.get(f"/api/battles/{battle_id}").get_json()["participants"][0]["id"]
    assert (
        client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": pick}).status_code
        == 201
    )
    matrix = client.get("/api/leaderboard/matrix").get_json()
    best = _node(_helpers("closestRivalry"), f"closestRivalry({json.dumps(matrix)})")
    assert best is not None
    assert best["aWins"] + best["bWins"] + best["ties"] == best["games"] > 0


@needs_node
def test_replay_takes_the_fullest_battle_whose_result_is_open():
    def battle(battle_id, lanes, mode="blind", voted=False):
        return {"id": battle_id, "mode": mode, "voted": voted, "participants": [{}] * lanes}

    js = _helpers("pickReplay")

    def picked(*battles):
        return _node(js, f"pickReplay({json.dumps(battles)})")["id"]

    # newest first: a two-agent race after a four-agent one does not shrink the replay
    assert picked(battle(9, 2, voted=True), battle(8, 4, "side")) == 8
    assert picked(battle(9, 4, voted=True), battle(8, 4, "side")) == 9
    # a battle still open for a blind vote is left alone while there is another one
    assert picked(battle(9, 4), battle(8, 2, "side")) == 8
    assert picked(battle(9, 2), battle(8, 3)) == 8
    assert _node(js, "pickReplay([])") is None


@needs_node
def test_running_order_and_race_clock():
    js = _helpers("raceOrder", "fmtClock")
    lanes = [
        {"label": "A", "state": "run", "n": 2, "ms": 0},
        {"label": "B", "state": "done", "n": 3, "ms": 4100},
        {"label": "C", "state": "out", "n": 8, "ms": 9000},
        {"label": "D", "state": "done", "n": 5, "ms": 2600},
    ]
    assert _node(js, f"raceOrder({json.dumps(lanes)})") == ["D", "B", "A", "C"]
    tied = [
        {"label": "B", "state": "run", "n": 1, "ms": 0},
        {"label": "A", "state": "run", "n": 1, "ms": 0},
    ]
    assert _node(js, f"raceOrder({json.dumps(tied)})") == ["A", "B"]
    assert _node(js, "[fmtClock(0), fmtClock(7421), fmtClock(65009), fmtClock(-5)]") == [
        "00:00.00",
        "00:07.42",
        "01:05.00",
        "00:00.00",
    ]
