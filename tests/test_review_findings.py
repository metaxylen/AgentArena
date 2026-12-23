"""Findings of the calm UI code review on the battle side (T-514)."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from src.agents.base import run_agent
from src.agents.runner import run_participant
from src.agents.types import Limits, ToolContext
from src.api import create_app
from src.api.config import TestConfig
from src.api.demo_battles import _verdict_reason, build_battle
from tests.demo_helpers import make_battle, read_stream

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "src" / "frontend" / "static"
needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")


def data(name):
    return json.loads((ROOT / "data" / name).read_text(encoding="utf-8"))


def js(name):
    return (STATIC / "js" / name).read_text(encoding="utf-8")


def function_source(source, name):
    start = source.index(f"  function {name}(")
    return source[start : source.index("\n  }\n", start) + 4]


def node(script):
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(out.stdout)


def kept(app, battle_id):
    """What the server holds for a battle: lane order and every event."""
    battle = app.config["STORE"]._battles[battle_id]
    return [p["agent"]["id"] for p in battle["participants"]], battle["events"]


def saved_app(path):
    class Saved(TestConfig):
        BATTLES_FILE = str(path)

    return create_app(Saved)


# ---------- 1: blind lanes cannot be recomputed from public numbers ----------


def recomputed(battle_id, task_id, picked):
    """What anyone with the repo can work out: battle id, task id and the ids they sent."""
    agents = {a["id"]: a for a in data("agents.json")}
    task = next(t for t in data("tasks.json") if t["id"] == task_id)
    participants = build_battle(battle_id, task, [agents[i] for i in picked], 0)[0]
    return [p["agent"]["id"] for p in participants]


def test_the_lane_order_cannot_be_recomputed_from_public_numbers():
    app = create_app(TestConfig)
    client = app.test_client()
    hits = 0
    for _ in range(8):
        battle_id = make_battle(client, 1, [1, 2, 3, 4])
        hits += kept(app, battle_id)[0] == recomputed(battle_id, 1, [1, 2, 3, 4])
    assert hits < 5  # 1 in 24 by chance; all 8 before the fix


def test_the_same_request_on_two_servers_gives_two_different_battles():
    runs = []
    for _ in range(2):
        app = create_app(TestConfig)
        runs.append(kept(app, make_battle(app.test_client()))[1])
    assert runs[0] != runs[1]  # durations too: they would name the lanes as well as the order


def test_the_price_per_token_does_not_name_a_scripted_lane():
    app = create_app(TestConfig)
    client = app.test_client()
    listed = data("agents.json")[0]["usd_per_1k_tokens"]
    ratios = set()
    for _ in range(4):
        events = kept(app, make_battle(client, 1, [1, 2]))[1]
        lanes = app.config["STORE"]._battles[max(app.config["STORE"]._battles)]["participants"]
        label = next(p["label"] for p in lanes if p["agent"]["id"] == 1)
        last = [e for e in events if e["participant_label"] == label and "input_tokens" in e][-1]
        tokens = last["input_tokens"] + last["output_tokens"]
        ratios.add(round(last["cost_usd"] / tokens * 1000, 5))
    assert len(ratios) > 1 and ratios != {listed}


def test_replay_and_restart_keep_the_lanes(tmp_path):
    app = saved_app(tmp_path / "battles.json")
    client = app.test_client()
    battle_id = make_battle(client, 1, [1, 2, 3, 4])
    first = read_stream(client, battle_id)
    assert read_stream(client, battle_id) == first
    again = saved_app(tmp_path / "battles.json")
    assert kept(again, battle_id) == kept(app, battle_id)


def test_a_battle_saved_before_the_seed_loads_as_it_ran(tmp_path):
    path = tmp_path / "battles.json"
    entry = {"id": 3, "task_id": 1, "agent_ids": [1, 2, 3], "finished": True, "votes": []}
    path.write_text(json.dumps({"version": 1, "next_id": 4, "battles": [entry]}))
    assert kept(saved_app(path), 3)[0] == recomputed(3, 1, [1, 2, 3])


def test_the_warm_start_battles_are_the_same_on_every_fresh_start():
    class Warm(TestConfig):
        DEMO_HISTORY = True

    first, second = create_app(Warm), create_app(Warm)
    assert kept(first, 1) == kept(second, 1) and kept(first, 12) == kept(second, 12)


def test_an_unvoted_blind_battle_moves_no_public_figure_of_its_agents():
    app = create_app(TestConfig)
    client = app.test_client()
    before = client.get("/api/leaderboard").get_json()
    for task_id in (1, 2, 3):
        read_stream(client, make_battle(client, task_id, [1, 2, 3, 4]))
    assert client.get("/api/leaderboard").get_json() == before


# ---------- 2: an engine error does not say which provider ran the lane ----------


class Broken:
    def complete(self, messages, tools):
        raise RuntimeError("429 from https://api.groq.com for llama-3.3-70b-versatile")


def test_a_failed_model_call_is_streamed_without_provider_details():
    events = []
    ctx = ToolContext(None, 5)
    result = run_agent(Broken(), [], "q", ctx, Limits(), lambda k, p: events.append((k, p)))
    assert "groq" in result.error  # kept for the server's own record
    ((kind, payload),) = events
    assert kind == "agent_error"
    assert not any(word in payload["error"].lower() for word in ("groq", "llama", "429"))


def test_a_missing_key_is_streamed_without_the_key_name():
    events = []

    class Battle:
        id = 1
        config = {"AGENTARENA_MODE": "live"}
        errored = set()

        def emit(self, kind, payload):
            events.append((kind, payload))

        def update(self, label, fields):
            pass

    agent = {"slug": "gemini-flash", "provider": "gemini", "model": "gemini-2.5-flash"}
    run_participant(Battle(), {"prompt": "q"}, "A", agent)
    text = next(p["error"] for k, p in events if k == "agent_error")
    assert "GEMINI" not in text and "gemini" not in text.lower() and ".env" not in text


# ---------- 4: the engines send running totals of tokens ----------


@needs_node
def test_the_token_count_is_the_latest_total_not_a_sum(client):
    events = read_stream(client, make_battle(client, 1, [1, 2]))
    lane = [e for e in events if e["data"].get("participant_label") == "A"]
    fed = [{**e["data"], "type": e["type"]} for e in lane]
    totals = [d["input_tokens"] + d["output_tokens"] for d in fed if "input_tokens" in d]
    shown = node(
        function_source(js("race-lanes.js"), "tokenTotal")
        + f"\nconsole.log(JSON.stringify({json.dumps(fed)}.reduce("
        "function (n, ev) { return tokenTotal(n, ev); }, 0)));"
    )
    assert shown == totals[-1]
    for name in ("battle.js", "replay.js"):
        assert "st.tokens = lanes.tokenTotal(st.tokens, ev)" in js(name)


# ---------- 11: the battle itself says how this visitor voted ----------


def test_the_battle_body_carries_the_visitors_own_vote(client):
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    url = f"/api/battles/{battle_id}"
    body = client.get(url).get_json()
    assert body["battle"]["my_vote"] is None
    pick = body["participants"][1]
    client.post(f"{url}/vote", json={"participant_id": pick["id"]})
    mine = client.get(url).get_json()["battle"]["my_vote"]
    assert mine == {"participant_id": pick["id"], "label": pick["label"]}
    assert client.application.test_client().get(url).get_json()["battle"]["my_vote"] is None


def test_the_poster_and_battle_page_do_not_search_the_history_for_the_vote():
    for name in ("share.js", "battle.js"):
        assert "/api/battles/history" not in js(name)


# ---------- 12: a real-engine battle has no speed to change ----------


def test_the_battle_body_says_when_the_real_engine_runs_it():
    class Real(TestConfig):
        ENGINE = "real"
        BATTLE_RUNNER = staticmethod(lambda battle_id, store: None)

    live = create_app(Real).test_client()
    assert live.get(f"/api/battles/{make_battle(live)}").get_json()["battle"]["live"] is True
    demo = create_app(TestConfig).test_client()
    assert demo.get(f"/api/battles/{make_battle(demo)}").get_json()["battle"]["live"] is False


# ---------- 13: one animation loop, however often Restart is pressed ----------


@needs_node
def test_pressing_restart_again_keeps_one_animation_loop():
    source = js("replay.js")
    script = """
      var queue = {}, ids = 0;
      var window = {
        requestAnimationFrame: function (f) { queue[++ids] = f; return ids; },
        cancelAnimationFrame: function (id) { delete queue[id]; }
      };
      var playing = false, lastFrame = null, frameId = 0, pos = 0, total = 100;
      var btn = { setAttribute: function () {}, querySelector: function () { return {}; } };
      function $() { return btn; }
      function setStatus() {}
    """
    script += function_source(source, "frame") + function_source(source, "setPlaying")
    script += """
      setPlaying(true); setPlaying(true); setPlaying(true);
      console.log(JSON.stringify(Object.keys(queue).length));
    """
    assert node(script) == 1


# ---------- 14: the replay can show a long prompt ----------


def test_the_replay_has_the_same_show_prompt_control_as_the_battle(client):
    battle_id = make_battle(client)
    for url in (f"/battle/{battle_id}", f"/battle/{battle_id}/replay"):
        html = client.get(url).get_data(as_text=True)
        assert 'id="promptToggle" type="button" class="step-more' in html
    for name in ("battle.js", "replay.js"):
        assert "lanes.promptToggle(" in js(name)


# ---------- the reason a wrong answer gets reads as one sentence ----------


def test_the_quoted_answer_in_a_judge_reason_ends_cleanly():
    for task in data("tasks.json"):
        reason = _verdict_reason("wrong", task, 1000, 3)
        assert ".)." not in reason, reason
        quoted = reason[reason.index("(") + 1 : -2]
        answer = task["solution"]["answer"]
        if quoted.endswith("\u2026"):  # a long answer is cut between words
            assert answer.startswith(quoted[:-1] + " "), reason
        else:
            assert answer.rstrip(".") == quoted, reason
