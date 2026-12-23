"""Battle replay page at a chosen speed (S-04).

The page reads the finished battle's whole event list once (the stream at a high `speed`) and
plays it back in the browser on its own clock, so the speed buttons and the timeline act at once
without reconnecting.
"""

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.demo_helpers import make_battle, read_stream

STATIC = Path(__file__).resolve().parents[1] / "src" / "frontend" / "static"


def replay_js():
    return (STATIC / "js" / "replay.js").read_text(encoding="utf-8")


def test_the_replay_page_renders_for_a_battle(client):
    battle_id = make_battle(client)
    response = client.get(f"/battle/{battle_id}/replay")
    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert f'data-battle-id="{battle_id}"' in html
    assert "js/replay.js" in html and "css/replay.css" in html and "css/battle.css" in html


def test_an_unknown_battle_is_the_styled_404(client):
    response = client.get("/battle/999/replay")
    assert response.status_code == 404
    assert "We could not find that page" in response.get_data(as_text=True)


def test_the_speeds_are_a_labelled_group_of_buttons_with_one_pressed(client):
    html = client.get(f"/battle/{make_battle(client)}/replay").get_data(as_text=True)
    assert 'id="replaySpeed" class="aa-seg replay-speed" role="group" aria-label="Speed"' in html
    speeds = re.findall(r'data-speed="([\d.]+)" aria-pressed="(true|false)"', html)
    assert [s for s, _ in speeds] == ["0.5", "1", "2", "4", "8"]
    assert [s for s, on in speeds if on == "true"] == ["1"]


def test_the_timeline_and_play_controls_are_labelled(client):
    html = client.get(f"/battle/{make_battle(client)}/replay").get_data(as_text=True)
    assert '<label for="replaySeek"' in html
    assert re.search(r'<button[^>]*id="replayPlay"[^>]*aria-pressed="false"', html)
    assert re.search(r'<button[^>]*id="replayRestart"', html)


def test_the_page_links_back_to_the_live_battle_and_vote(client):
    battle_id = make_battle(client)
    html = client.get(f"/battle/{battle_id}/replay").get_data(as_text=True)
    assert f'href="/battle/{battle_id}"' in html


def test_the_battle_page_links_to_its_replay(client):
    battle_id = make_battle(client)
    html = client.get(f"/battle/{battle_id}").get_data(as_text=True)
    assert f'href="/battle/{battle_id}/replay"' in html


def test_replay_js_reads_the_whole_stream_once_and_keeps_names_blind(client):
    js = replay_js()
    assert "/stream?speed=" in js  # one fast read of the event list, no EventSource
    assert "EventSource" not in js
    assert "display_name" in js  # names only from GET /api/battles/<id>, which stays blind
    assert ".innerHTML" not in js  # model output goes in with textContent only


def test_the_speeds_run_from_half_to_eight_times(client):
    assert "[0.5, 1, 2, 4, 8]" in replay_js()


def _function_source(js, name):
    start = js.index(f"  function {name}(")
    return js[start : js.index("\n  }\n", start) + 4]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")
def test_parse_sse_gives_back_the_streamed_events(client):
    battle_id = make_battle(client)
    events = read_stream(client, battle_id)
    body = client.get(f"/api/battles/{battle_id}/stream").get_data(as_text=True)
    script = (
        _function_source(replay_js(), "parseSse")
        + f"\nconsole.log(JSON.stringify(parseSse({json.dumps(body)})));\n"
    )
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    parsed = json.loads(out.stdout)
    assert [e["type"] for e in parsed] == [e["type"] for e in events]
    assert parsed[-1]["duration_ms"] == events[-1]["data"]["duration_ms"]
    assert parsed[5] == {"type": events[5]["type"], **events[5]["data"]}
