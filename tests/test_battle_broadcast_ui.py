"""S-10: the battle page as a live broadcast (battle-broadcast.js and battle-broadcast.css).

The pure helpers (race clock, light schedule, running order, verdict order) run in Node; the
running order is also replayed over real streamed battles. The rest pins the hooks battle.js
relies on, the skip paths and the reduced-motion equivalents.
"""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.demo_helpers import make_battle, read_stream

STATIC = Path(__file__).resolve().parent.parent / "src" / "frontend" / "static"

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")

HELPERS = ("clockText", "lightsSchedule", "raceOrder", "revealOrder", "signed")


def _read(rel):
    return (STATIC / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


def _function_source(js, name):
    start = js.index(f"  function {name}(")
    return js[start : js.index("\n  }\n", start) + 4]


def _node(call):
    js = _read("js/battle-broadcast.js")
    src = "".join(_function_source(js, n) for n in HELPERS)
    script = src + f"\nconsole.log(JSON.stringify({call}));\n"
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(out.stdout)


# ---------- page wiring ----------


def test_battle_page_loads_the_broadcast_layer_before_battle_js(client):
    html = client.get(f"/battle/{make_battle(client)}").get_data(as_text=True)
    assert "css/battle-broadcast.css" in html
    assert html.index("js/battle-broadcast.js") < html.index("js/battle.js")
    assert html.index("js/race-lanes.js") < html.index("js/battle.js")
    # the stage wraps the running order and the lanes, so the lights can sit over both
    stage = html[html.index('id="raceStage"') :]
    assert stage.index('id="raceBarTracks"') < stage.index('id="battleLanesGrid"')
    # no lower-third banners over the lanes; Arena TV keeps them (and still calls bc.race)
    assert 'id="bcLowerThirds"' not in html


def test_battle_js_works_without_the_broadcast_layer():
    js = _read("js/battle.js")
    assert "var bc = window.AgentArena.broadcast || null;" in js
    assert '(bc ? bc.startLights($("raceStage")) : Promise.resolve())' in js
    assert "if (bc && !instant) bc.race(ev, laneState, displayName);" in js
    assert "} else {\n      showDock();\n    }" in js


def test_the_stream_opens_on_lights_out_and_only_for_the_newest_run():
    js = _read("js/battle.js")
    start = js[js.index("  function startStream") : js.index("  function openStream")]
    assert "var run = ++runId;" in start
    assert "if (run === runId) openStream();" in start
    assert "new EventSource" not in start
    assert "new EventSource" in js[js.index("  function openStream") :]


def test_the_vote_dock_slides_in_after_the_verdict():
    js = _read("js/battle.js")
    results = js[js.index("  function renderResultsPanel") :]
    assert "ev.winner_label, displayName).then(showDock);" in results
    assert 'if (bc && !instant) dock.classList.add("bc-dock-in");' in js


def test_names_flip_in_turn_only_after_a_fresh_vote():
    js = _read("js/battle.js")
    assert "revealAgentIdentities(!already);" in js
    reveal = js[js.index("  function revealAgentIdentities") :]
    assert "var delay = revealDelay(label);" in reveal
    assert 'card.style.setProperty("--reveal-delay", delay + "ms");' in reveal
    css = _read("css/finale.css")
    assert ".results-panel.is-revealing .result-who { animation: fnName" in css


def test_elo_change_counts_up_on_the_result_cards():
    js = _read("js/battle.js")
    deltas = js[js.index("  function showEloDeltas") : js.index("  /* Shows the result of a vote")]
    count = "bc.count(cell, d, fmt, { from: 0, ms: 600, delay: revealDelay(label) + 260 });"
    assert count in deltas
    assert 'elo.id = "eloDelta-" + label;' in js
    css = _read("css/battle.css")
    assert ".result-elo.is-up { color: var(--good); }" in css
    assert ".result-elo.is-down { color: var(--bad); }" in css


def test_the_tower_has_position_and_cost_cells_and_the_lane_has_the_tokens():
    js = _read("js/race-lanes.js")
    for cell in ("racePos", "raceCost", "raceTime", "laneTokens"):
        assert f'.id = "{cell}-" + label;' in js
    # the race shows position, letter and time (race-track.js); cost is on the result cards
    assert "if (track) track.update(ev, st, !instant);" in _read("js/battle.js")
    assert "costText(st.cost)" in _read("js/battle.js")


# ---------- skip and reduced motion ----------


def test_the_start_and_the_verdict_can_be_skipped_from_the_keyboard():
    js = _read("js/battle-broadcast.js")
    lights = js[js.index("  function startLights") : js.index("  /* ---------- 2.")]
    assert 'e.key === "Escape"' in lights
    assert 'skip.addEventListener("click", go);' in lights
    verdict = js[js.index("  function verdict(") : js.index("  /* ---------- 4.")]
    assert 'if (e.key === "Tab"' in verdict
    assert 'skip.addEventListener("click", endVerdict);' in verdict


def test_reduced_motion_has_a_static_equivalent_for_every_piece():
    js = _read("js/battle-broadcast.js")
    for fn in ("startLights", "verdict(", "count", "flip"):
        body = js[js.index(f"  function {fn}") :]
        body = body[: body.index("\n  }\n")]
        assert "reduced()" in body, fn
    css = _read("css/battle-broadcast.css")
    block = css[css.index("@media (prefers-reduced-motion: reduce)") :]
    pieces = (".bc-stamp", ".bc-lt", ".bc-board", ".bc-vrow.is-in", ".bc-flag", ".bc-gantry-plate")
    for selector in pieces:
        assert selector in block, selector


def test_the_start_takes_about_two_and_a_half_seconds():
    js = _read("js/battle-broadcast.js")
    assert "{ on: [260, 640, 1020, 1400, 1780], out: 2160, end: 2500 }" in js


# ---------- pure helpers in Node ----------


@needs_node
def test_race_clock_shows_tenths():
    got = _node("[clockText(0), clockText(4570), clockText(61049), clockText(-5)]")
    assert got == ["0:00.0", "0:04.5", "1:01.0", "0:00.0"]


@needs_node
def test_five_lights_then_lights_out():
    plan = _node("lightsSchedule()")
    assert len(plan["on"]) == 5
    assert plan["on"] == sorted(plan["on"])
    assert plan["on"][-1] < plan["out"] < plan["end"] <= 2600


@needs_node
def test_running_order_overtakes_by_steps_and_keeps_ties():
    prev = ["A", "B", "C", "D"]
    states = {
        "A": {"status": "Running", "steps": 1, "finish": 0},
        "B": {"status": "Running", "steps": 2, "finish": 0},
        "C": {"status": "Running", "steps": 1, "finish": 0},
        "D": {"status": "Running", "steps": 1, "finish": 0},
    }
    assert _node(f"raceOrder({json.dumps(states)}, {json.dumps(prev)})") == ["B", "A", "C", "D"]
    # a finished lane leads whatever its steps; a stopped lane drops to the back
    states["D"] = {"status": "Done", "steps": 1, "finish": 1}
    states["B"] = {"status": "Error", "steps": 5, "finish": 0}
    assert _node(f"raceOrder({json.dumps(states)}, {json.dumps(prev)})") == ["D", "A", "C", "B"]
    states["A"] = {"status": "Done", "steps": 3, "finish": 2}
    states["C"] = {"status": "Step limit", "steps": 4, "finish": 0}
    # both stopped: the one that got further stays ahead
    assert _node(f"raceOrder({json.dumps(states)}, {json.dumps(prev)})") == ["D", "A", "B", "C"]


@needs_node
def test_verdict_reads_from_last_place_to_the_winner_and_signs_elo():
    rows = [{"label": "B", "pos": 1}, {"label": "A", "pos": 2}, {"label": "C", "pos": 3}]
    assert [r["label"] for r in _node(f"revealOrder({json.dumps(rows)})")] == ["C", "A", "B"]
    assert _node("[signed(12), signed(-7), signed(0)]") == ["+12", "−7", "±0"]


@needs_node
@pytest.mark.parametrize("task_id", [1, 2, 3])
def test_running_order_over_a_real_stream_ends_in_finish_order(client, task_id):
    """Replays every lane event of a streamed battle through raceOrder, as battle.js does."""
    battle = make_battle(client, task_id=task_id, agent_ids=(1, 2, 3, 4))
    events = read_stream(client, battle)
    lanes = [e for e in events if e["data"].get("participant_label")]
    feed = json.dumps([{**e["data"], "type": e["type"]} for e in lanes])
    labels = sorted({e["data"]["participant_label"] for e in lanes})
    call = (
        "(function(){var ev=" + feed + ",labels=" + json.dumps(labels) + ",st={},order=labels,n=0;"
        "labels.forEach(function(l){st[l]={status:'Waiting',steps:0,finish:0};});"
        "ev.forEach(function(e){var s=st[e.participant_label];"
        "if(e.step!=null)s.steps=Math.max(s.steps,e.step);"
        "if(e.type==='agent_started')s.status='Running';"
        "if(e.type==='agent_finished'&&e.status==='limit')s.status='Step limit';"
        "else if(e.type==='agent_finished'){s.status='Done';s.finish=++n;}"
        "if(e.type==='agent_error')s.status='Error';"
        "order=raceOrder(st,order);});"
        "return {order:order,st:st};})()"
    )
    got = _node(call)
    done = [lab for lab in got["order"] if got["st"][lab]["status"] == "Done"]
    assert done == sorted(done, key=lambda lab: got["st"][lab]["finish"])
    stopped = [lab for lab in got["order"] if got["st"][lab]["status"] in ("Error", "Step limit")]
    assert got["order"][len(got["order"]) - len(stopped) :] == stopped


# R-05: with reduced motion the start used to leave a static "GO" plate over the running order
# for 0.9 s; it now adds nothing to the stage and the race starts at once.
_LIGHTS_DOM = """
const nodes = {};
function node(tag) {
  return { tagName: tag, children: [], className: "", textContent: "", attrs: {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener() {}, remove() {} };
}
nodes.liveAnnouncer = node("DIV");
global.window = { AgentArena: {}, matchMedia: () => ({ matches: REDUCED }) };
global.document = { getElementById: (id) => nodes[id] || null, createElement: node,
  createTextNode: node, addEventListener() {}, removeEventListener() {}, body: node("BODY") };
"""


def _start_lights(reduced):
    script = (
        f"const REDUCED = {'true' if reduced else 'false'};\n"
        + _LIGHTS_DOM
        + _read("js/battle-broadcast.js")
        + """
const stage = node("DIV");
let started = false;
window.AgentArena.broadcast.startLights(stage).then(() => { started = true; });
setTimeout(() => {
  console.log(JSON.stringify({ started, children: stage.children.length,
    said: nodes.liveAnnouncer.textContent }));
  process.exit(0);
}, 20);
"""
    )
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(out.stdout)


@needs_node
def test_reduced_motion_starts_the_race_at_once_without_covering_the_running_order():
    got = _start_lights(reduced=True)
    assert got == {"started": True, "children": 0, "said": "The race is on."}


@needs_node
def test_the_animated_start_puts_the_gantry_on_the_stage_and_waits_for_lights_out():
    got = _start_lights(reduced=False)
    assert got["started"] is False
    assert got["children"] == 1
    assert got["said"] == "The race is about to start."
