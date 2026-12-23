"""R-05 polish: layout that holds still while pages load, and the fixes found in the QA pass.

Each test names the feature task it belongs to, so it can move back with its fix.
"""

import json
import shutil
import subprocess
from html import escape
from pathlib import Path

import pytest

from tests.demo_helpers import make_battle

STATIC = Path(__file__).resolve().parent.parent / "src" / "frontend" / "static"

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")


def _read(rel):
    return (STATIC / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


# ---------- T-508: the battle header is rendered on the server ----------


def test_the_battle_header_arrives_with_the_page(client):
    html = client.get(f"/battle/{make_battle(client)}").get_data(as_text=True)
    task = client.get("/api/tasks/1").get_json()["task"]
    assert f'<h1 id="battleTaskTitle" class="battle-title">{escape(task["title"])}</h1>' in html
    assert f'class="battle-prompt">{escape(task["prompt"])}</p>' in html
    assert '<span id="battleTaskCategory" class="aa-badge aa-badge-math">Math</span>' in html
    assert 'class="aa-badge aa-badge-medium">Medium</span>' in html
    assert ">Blind</span>" in html
    assert f"<title>{escape(task['title'])} — Live battle — AgentArena</title>" in html
    # the clock starts in the format the broadcast layer keeps, so its width does not change
    assert ">0:00.0</strong>" in html
    assert "Loading the battle&hellip;</h1>" not in html


def test_a_side_by_side_battle_says_so_before_any_script_runs(client):
    resp = client.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 2], "mode": "side"})
    html = client.get(f"/battle/{resp.get_json()['battle_id']}").get_data(as_text=True)
    assert 'class="aa-badge mode-badge is-side"' in html
    assert ">Side by side</span>" in html


def test_a_visitor_task_title_is_escaped_in_the_server_rendered_header(client):
    body = {
        "title": "<b>bold</b> trip plan",
        "prompt": "Plan <script>alert(1)</script> three days in Ankara on a budget.",
        "category": "reasoning",
    }
    task_id = client.post("/api/tasks", json=body).get_json()["task"]["id"]
    html = client.get(f"/battle/{make_battle(client, task_id=task_id, agent_ids=(1, 2))}").get_data(
        as_text=True
    )
    assert "<b>bold</b>" not in html
    assert "&lt;b&gt;bold&lt;/b&gt; trip plan" in html
    assert "<script>alert(1)</script>" not in html


def test_the_prompt_toggle_is_settled_before_the_battle_loads():
    js = _read("js/battle.js")
    sync = js.index("  function syncPromptToggle()")
    assert js.index("  syncPromptToggle();\n", sync) < js.index("  function loadBattle()")
    assert 'window.addEventListener("resize", syncPromptToggle);' in js


# ---------- S-10: the race stage keeps its room while the battle loads ----------


def test_the_race_stage_holds_the_loading_box_and_its_room_until_the_lanes_exist(client):
    html = client.get(f"/battle/{make_battle(client)}").get_data(as_text=True)
    stage = html[html.index('<div id="raceStage" class="race-stage is-pending">') :]
    # the loading and error box sits inside the stage, before the running order
    assert stage.index('id="battleStateBox"') < stage.index('id="raceBarTracks"')
    css = _read("css/battle-broadcast.css")
    assert ".race-stage.is-pending {\n  min-height: 100vh;\n}" in css
    assert ".race-stage.is-pending > .race-bar-card {\n  display: none;\n}" in css
    js = _read("js/battle.js")
    start = js[js.index("  function startStream()") : js.index("  function openStream()")]
    assert start.index("renderInitialLayout();") < start.index(
        'stage.classList.remove("is-pending");'
    )


# ---------- T-415: the agent card header arrives with the page ----------


def test_the_agent_card_header_is_rendered_on_the_server(client):
    agent = client.get("/api/agents").get_json()["agents"][0]
    html = client.get(f"/agents/{agent['id']}").get_data(as_text=True)
    assert f'<h1 id="agentName" class="aa-title">{escape(agent["display_name"])}</h1>' in html
    assert f'style="--chip: {agent["color"]}"' in html
    assert f"{agent['model']}</p>" in html
    # T-516: only an unavailable agent is marked, and the tools are one plain sentence
    assert "Unavailable</span>" not in html
    words = {"python_exec": "Python", "calculator": "a calculator", "file_read": "a file reader"}
    sentence = html[html.index('<p class="ag-tools">') :]
    sentence = sentence[: sentence.index("</p>")]
    assert all(words[t] in sentence for t in agent["tools"])
    assert f"<title>{escape(agent['display_name'])} — Agent card — AgentArena</title>" in html
    # the "of N agents" line keeps its height before the position is known
    assert '<span id="agentPosOf" class="aa-label">&nbsp;</span>' in html


def test_a_disabled_agent_shows_unavailable_and_its_reason_without_a_script(client):
    off = next(a for a in client.get("/api/agents").get_json()["agents"] if not a["enabled"])
    html = client.get(f"/agents/{off['id']}").get_data(as_text=True)
    assert '<span class="aa-badge ag-off" title="' in html and ">Unavailable</span>" in html
    assert f'<span class="ag-off-reason">{escape(off["disabled_reason"])}</span>' in html


def test_the_agent_card_loads_inside_the_figures_strip():
    js = _read("js/agent.js")
    load = js[js.index("  function load()") :]
    assert 'api.showLoading(figures, "Loading the agent card\\u2026");' in load
    assert 'figures.firstChild.className = "ag-fig-loading";' in load
    css = _read("css/agent.css")
    assert ".ag-figures > li.ag-fig-loading {" in css
    assert "#agentEloChart {\n  min-height: 287px;\n}" in css


# ---------- T-508: one chip row on every page ----------

CHIP_PAGES = {
    "/arena": ("categoryFilterGroup", "js/arena.js"),
    "/tasks": ("taskFilterGroup", "js/tasks.js"),
    "/history": ("categoryTabs", "js/history.js"),
    "/leaderboard": ("leaderboardTabs", "js/leaderboard.js"),
}


@pytest.mark.parametrize("path", sorted(CHIP_PAGES))
def test_every_category_row_starts_with_all_and_uses_the_shared_chips(client, path):
    group_id, script = CHIP_PAGES[path]
    html = client.get(path).get_data(as_text=True)
    group = html[html.index(f'id="{group_id}"') :]
    group = group[: group.index("</div>")]
    assert 'class="aa-seg" role="group"' in group
    first = group.index("<button")
    assert group[first:].startswith(
        '<button type="button" class="btn btn-outline-secondary btn-sm active" '
        'data-category="all" aria-pressed="true">All</button>'
    )
    assert html.index("js/chips.js") < html.index(script)
    # the page no longer flips the pressed chip itself
    js = _read(script)
    assert "chips.bind(" in js
    assert 'b.setAttribute("aria-pressed"' not in js


def test_the_other_chip_rows_use_the_shared_chips_too():
    for script, attr in (
        ("js/leaderboard.js", '"data-rank"'),
        ("js/history.js", "attr"),
        ("js/agent.js", '"data-category"'),
        ("js/arena-reference.js", '"data-board"'),
    ):
        js = _read(script)
        assert "chips.bind(" in js and attr in js, script
        assert 'b.setAttribute("aria-pressed"' not in js, script


def _chips(call):
    script = (
        "global.window = {};\n" + _read("js/chips.js") + f"\nconsole.log(JSON.stringify({call}));\n"
    )
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(out.stdout)


@needs_node
def test_arrow_keys_home_and_end_move_along_a_chip_row():
    keys = ["ArrowRight", "ArrowLeft", "Home", "End", "Tab", "Enter"]
    got = _chips(
        f"{json.dumps(keys)}.map(k => [0, 2, 5].map(i => "
        "window.AgentArena.chips.nextIndex(i, 6, k)))"
    )
    assert got == [
        [1, 3, 0],  # right wraps from the last chip to the first
        [5, 1, 4],  # left wraps from the first to the last
        [0, 0, 0],
        [5, 5, 5],
        [-1, -1, -1],  # Tab and Enter stay with the browser
        [-1, -1, -1],
    ]
    assert _chips("window.AgentArena.chips.nextIndex(0, 0, 'ArrowRight')") == -1


# ---------- S-08 / S-03: the quick battle stays on the curated catalog ----------


@needs_node
def test_quick_battle_never_draws_a_visitor_task_but_run_this_task_still_can():
    from tests.test_home_wow import SEEDED, _helpers
    from tests.test_home_wow import _node as home_node

    tasks = [{"id": 1}, {"id": 2}, {"id": 1001, "submitted": True}, {"id": 1002, "submitted": True}]
    agents = [{"id": i, "enabled": True} for i in (1, 2, 3, 4)]
    js = SEEDED + _helpers("pickQuickBattle")
    picks = home_node(
        js,
        "Array.from({length: 40}, function () { return pickQuickBattle("
        f"{json.dumps(tasks)}, {json.dumps(agents)}, [], null, rnd).task.id; }})",
    )
    assert set(picks) == {1, 2}
    # recent curated tasks are skipped, but never in favour of a visitor's task
    recent = home_node(
        js,
        f"pickQuickBattle({json.dumps(tasks)}, {json.dumps(agents)}, [1], null, rnd).task.id",
    )
    assert recent == 2
    assert (
        home_node(
            js,
            f"pickQuickBattle({json.dumps(tasks)}, {json.dumps(agents)}, [], 1002, rnd).task.id",
        )
        == 1002
    )
    only_visitor = json.dumps(tasks[2:])
    assert (
        home_node(js, f"pickQuickBattle({only_visitor}, {json.dumps(agents)}, [], null, rnd)")
        is None
    )


def test_the_task_mapping_keeps_the_submitted_flag():
    assert "submitted: !!t.submitted" in _read("js/main.js")
