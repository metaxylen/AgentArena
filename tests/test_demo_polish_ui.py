"""R-05 polish: layout that holds still while pages load, and the fixes found in the QA pass.

Each test names the feature task it belongs to, so it can move back with its fix.
"""

from html import escape
from pathlib import Path

from tests.demo_helpers import make_battle

STATIC = Path(__file__).resolve().parent.parent / "src" / "frontend" / "static"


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
    assert '<span class="aa-badge ag-on">Enabled</span>' in html
    assert html.count('<i class="bi bi-wrench" aria-hidden="true"></i>') == len(agent["tools"])
    assert f"<title>{escape(agent['display_name'])} — Agent card — AgentArena</title>" in html
    # the "of N agents" line keeps its height before the position is known
    assert '<span id="agentPosOf" class="aa-label">&nbsp;</span>' in html


def test_a_disabled_agent_shows_off_and_its_reason_without_a_script(client):
    off = next(a for a in client.get("/api/agents").get_json()["agents"] if not a["enabled"])
    html = client.get(f"/agents/{off['id']}").get_data(as_text=True)
    assert '<span class="aa-badge ag-off" title="' in html
    assert f'<span class="ag-off-reason">{escape(off["disabled_reason"])}</span>' in html


def test_the_agent_card_loads_inside_the_figures_strip():
    js = _read("js/agent.js")
    load = js[js.index("  function load()") :]
    assert 'api.showLoading(figures, "Loading the agent card\\u2026");' in load
    assert 'figures.firstChild.className = "ag-fig-loading";' in load
    css = _read("css/agent.css")
    assert ".ag-figures > li.ag-fig-loading {" in css
    assert "#agentEloChart {\n  min-height: 287px;\n}" in css
