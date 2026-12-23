"""Stats pages (T-411, T-413, T-415, T-417): the new pages, routes and the JS that carries them.

The page scripts are plain JS, so most checks pin the lines that matter. The small pure
helpers (scales, rank spread, matrix shading, paging) are also run in Node; those tests are
skipped where Node is not installed.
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


# ---------- routes and navbar ----------


def test_history_page_renders_with_filters_and_pager(client):
    resp = client.get("/history")
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    for needle in (
        'id="statusTabs"',
        '<select id="categorySelect"',
        'id="historyList"',
        'id="nextPage"',
    ):
        assert needle in html
    assert "js/history.js" in html


def test_navbar_links_to_history_and_marks_it_active(client):
    html = client.get("/history").get_data(as_text=True)
    assert 'href="/history"' in html
    assert 'aria-current="page"' in html[html.index('href="/history"') - 200 :][:400]
    home = client.get("/").get_data(as_text=True)
    assert 'href="/history"' in home


def test_agent_card_page_exists_for_known_agents_only(client):
    resp = client.get("/agents/1")
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    assert "js/agent.js" in html
    assert 'id="agentCategories"' in html
    assert 'id="agentOpponents"' in html
    missing = client.get("/agents/999")
    assert missing.status_code == 404
    # the 404 page is not the agent card, so no nav item claims it
    assert 'aria-current="page"' not in missing.get_data(as_text=True)


# ---------- T-411: blind or side by side ----------


def test_arena_offers_both_modes_with_blind_first():
    html = (FRONTEND / "templates" / "arena.html").read_text(encoding="utf-8")
    assert 'name="battleMode" value="blind" checked' in html
    assert 'name="battleMode" value="side"' in html
    js = _read("js/arena.js")
    assert "mode: state.mode" in js
    assert 'params.get("mode") === "side"' in js or "mode=side" in js or '"side"' in js


def test_side_battle_shows_names_and_takes_no_vote(client):
    resp = client.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 2], "mode": "side"})
    assert resp.status_code == 201
    battle_id = resp.get_json()["battle_id"]
    read_stream(client, battle_id)
    battle = client.get(f"/api/battles/{battle_id}").get_json()["battle"]
    assert battle["mode"] == "side"
    js = _read("js/battle.js")
    assert "state.battle.mode" in js
    assert 'id="sideNote"' in client.get(f"/battle/{battle_id}").get_data(as_text=True)


def test_battle_page_handles_side_mode():
    js = _read("js/battle.js")
    # no dock, no vote keys and no Elo snapshot when nobody votes
    assert js.count('meta.mode === "side"') >= 3
    assert "known.realName" in js


# ---------- T-413 / T-415: leaderboard ----------


def test_leaderboard_has_ranking_toggle_whiskers_and_matrix(client):
    html = client.get("/leaderboard").get_data(as_text=True)
    assert 'id="rankByTabs"' in html
    for rank in ("elo", "bt", "quality_per_dollar", "steps_per_solve"):
        assert f'data-rank="{rank}"' in html
    assert 'id="matrixWrap"' in html
    js = _read("js/leaderboard.js")
    assert '"/api/leaderboard/matrix?category="' in js or "/api/leaderboard/matrix" in js
    assert "rank_by" in _read("js/main.js")


def test_matrix_and_ranking_apis_answer_the_shapes_the_page_reads(client):
    make_battle(client)
    rows = client.get("/api/leaderboard?rank_by=bt").get_json()
    assert rows["rank_by"] == "bt"
    row = rows["rows"][0]
    for key in ("elo_ci_low", "elo_ci_high", "rank_low", "rank_high", "bt_rating"):
        assert key in row
    matrix = client.get("/api/leaderboard/matrix").get_json()
    assert len(matrix["cells"]) == len(matrix["agents"])


@needs_node
def test_whisker_scale_and_rank_spread():
    js = _read("js/leaderboard.js")
    src = "".join(_function_source(js, n) for n in ("scaleX", "whiskerDomain", "spreadText"))
    rows = [
        {"elo": 1500, "eloLow": 1450, "eloHigh": 1550},
        {"elo": 1400, "eloLow": None, "eloHigh": None},
    ]
    domain = _node(src, f"whiskerDomain({json.dumps(rows)})")
    assert domain[0] < 1400 and domain[1] > 1550
    assert _node(src, "[scaleX(10, 0, 10, 92, 3), scaleX(5, 5, 5, 92, 3)]") == [89, 46]
    spreads = _node(
        src,
        "[spreadText({rankLow: 1, rankHigh: 3}), spreadText({rankLow: 2, rankHigh: 2}),"
        " spreadText({rankLow: null, rankHigh: 1})]",
    )
    assert spreads == ["1–3", "2", "–"]


@needs_node
def test_matrix_shading():
    src = _function_source(_read("js/leaderboard.js"), "heatTone")
    tones = _node(src, "[heatTone(null), heatTone(100), heatTone(25), heatTone(50)]")
    assert tones[0] is None
    assert tones[1] == {"tone": "win", "strength": 1}
    assert tones[2] == {"tone": "loss", "strength": 0.5}
    assert tones[3] == {"tone": "win", "strength": 0}


@needs_node
def test_ticked_agents_open_compare_with_the_category_on_screen():
    src = _function_source(_read("js/leaderboard.js"), "compareHref")
    got = _node(src, "[compareHref([1, 2], 'all'), compareHref([3, 1, 4], 'code')]")
    assert got == ["/compare?agents=1,2", "/compare?agents=3,1,4&category=code"]


@needs_node
def test_a_single_game_is_shaded_fainter_than_four():
    src = _function_source(_read("js/leaderboard.js"), "gameWeight")
    one, two, four, nine = _node(src, "[1, 2, 4, 9].map(gameWeight)")
    assert one < two < four == nine == 1


def test_leaderboard_lets_the_visitor_tick_agents_to_compare(client):
    html = client.get("/leaderboard").get_data(as_text=True)
    assert 'id="compareBtn"' in html and 'id="rankBySelect"' in html
    assert "eloChartContainer" not in html
    assert "const MAX_PICKS = 4;" in _read("js/leaderboard.js")


# ---------- T-417: history ----------


@needs_node
def test_history_paging():
    src = _function_source(_read("js/history.js"), "pageSummary")
    pages = _node(src, "[pageSummary(1, 20, 45), pageSummary(3, 20, 45), pageSummary(1, 20, 0)]")
    assert pages[0] == {"first": 1, "last": 20, "pages": 3}
    assert pages[1] == {"first": 41, "last": 45, "pages": 3}
    assert pages[2] == {"first": 0, "last": 0, "pages": 1}


@needs_node
def test_time_ago():
    src = _function_source(_read("js/main.js"), "timeAgo")
    now = 1_800_000_000_000
    iso = "new Date(%d).toISOString()"
    got = _node(
        src,
        f"[timeAgo({iso % (now - 5000)}, {now}), timeAgo({iso % (now - 600000)}, {now}),"
        f" timeAgo({iso % (now - 7200000)}, {now}), timeAgo({iso % (now - 90000000)}, {now}),"
        f" timeAgo('nope', {now})]",
    )
    assert got == ["just now", "10 min ago", "2 h ago", "yesterday", ""]


def test_history_rows_link_back_to_their_battles():
    js = _read("js/history.js")
    assert '"/battle/" + b.id' in js or "'/battle/' + b.id" in js
    assert "/api/battles/history?" in js


# ---------- R-05: one navbar on every page ----------


def test_navbar_order_and_active_item_per_page(client):
    order = ["/", "/arena", "/compare", "/leaderboard", "/history", "/tasks", "/about"]
    html = client.get("/").get_data(as_text=True)
    nav = html[html.index('id="mainNav"') :]
    positions = [nav.index(f'href="{path}"') for path in order]
    assert positions == sorted(positions)
    for page, active in [("/tasks/new", "/tasks"), ("/agents/1", "/leaderboard")]:
        html = client.get(page).get_data(as_text=True)
        assert f'aria-current="page" href="{active}"' in html, page
    assert 'aria-current="page"' not in client.get("/battle/999/replay").get_data(as_text=True)


@pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")
def test_the_arena_reference_is_fetched_once_and_refetched_after_a_failure():
    main = (STATIC / "js" / "main.js").read_text(encoding="utf-8")
    start = main.index("  var arenaReferencePromise")
    end = main.index("  window.AgentArena = {")
    script = (
        "var calls = 0, fail = true;\n"
        "function fetchJson() { calls++; return fail ? Promise.reject(new Error('x'))"
        " : Promise.resolve({ok: 1}); }\n"
        + main[start:end]
        + "arenaReference().catch(function () {\n"
        "  fail = false;\n"
        "  return Promise.all([arenaReference(), arenaReference()]);\n"
        "}).then(function (r) { console.log(JSON.stringify({calls: calls, ok: r[0].ok})); });\n"
    )
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    assert json.loads(out.stdout) == {"calls": 2, "ok": 1}
