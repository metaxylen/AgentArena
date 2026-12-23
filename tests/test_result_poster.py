"""Result poster (T-419-B): the share panel, the preview dialog, the poster maths and the link tags.

The poster is drawn by plain JS on a canvas, so the page checks pin the lines that carry the
behaviour, and the pure helpers of share.js (the 70/15/15 split, ordering, times, the judge
against the vote) run in Node against real streamed battles. Node tests are skipped where Node
is not installed.
"""

import json
import re
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

from tests.demo_helpers import make_battle, read_stream

FRONTEND = Path(__file__).resolve().parent.parent / "src" / "frontend"
STATIC = FRONTEND / "static"
SHARE_JS = STATIC / "js" / "share.js"

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")


def _read(rel):
    return (STATIC / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


def _node(call):
    script = f"var S = require({json.dumps(str(SHARE_JS))});\nconsole.log(JSON.stringify({call}));"
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(out.stdout)


def _finished_battle(client, task_id, agent_ids=(1, 2, 3, 4)):
    battle_id = make_battle(client, task_id=task_id, agent_ids=agent_ids)
    events = read_stream(client, battle_id)
    winner = next(e["data"] for e in events if e["type"] == "judge_result")["winner_label"]
    return battle_id, winner, client.get(f"/api/battles/{battle_id}").get_json()


# ---------- page ----------


def test_battle_page_includes_the_poster_panel_and_dialog(client):
    html = client.get(f"/battle/{make_battle(client)}").get_data(as_text=True)
    panel = html.split('id="sharePanel"', 1)[1].split(">", 1)[0]
    assert "hidden" in panel
    for el in (
        "sharePosterBtn",
        "posterDialog",
        "posterCanvas",
        "posterDownloadBtn",
        "posterCopyBtn",
        "posterLinkBtn",
        "posterShareBtn",
    ):
        assert f'id="{el}"' in html, el
    assert '<dialog id="posterDialog"' in html
    assert 'data-poster-format="portrait"' in html and 'data-poster-theme="paper"' in html
    assert 'id="posterStatus" class="poster-status" role="status" aria-live="polite"' in html
    assert "css/share.css" in html
    # the share button stays hidden until share.js finds Web Share
    assert re.search(r'id="posterShareBtn"[^>]*\bhidden\b', html)


def test_battle_page_has_link_preview_tags(client):
    battle_id = make_battle(client)
    html = client.get(f"/battle/{battle_id}").get_data(as_text=True)
    assert f'<meta property="og:title" content="Battle {battle_id} on AgentArena">' in html
    assert '<meta name="twitter:card" content="summary_large_image">' in html
    image = re.search(r'<meta property="og:image" content="([^"]+)">', html).group(1)
    assert image.startswith("http://localhost/static/img/og-battle.png")
    assert client.get("/static/img/og-battle.png").status_code == 200


def test_other_pages_use_their_own_title_for_the_preview(client):
    html = client.get("/leaderboard").get_data(as_text=True)
    title = re.search(r"<title>(.*?)</title>", html).group(1)
    assert f'<meta property="og:title" content="{title}">' in html


def test_og_image_is_a_1200_by_630_png():
    data = (STATIC / "img" / "og-battle.png").read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    width, height = struct.unpack(">II", data[16:24])
    assert (width, height) == (1200, 630)
    assert len(data) < 200 * 1024


# ---------- script ----------


def test_poster_waits_for_the_fonts_and_honours_reduced_motion():
    js = _read("js/share.js")
    assert "document.fonts.load(" in js and "document.fonts.ready" in js
    assert "Promise.all([prepare(e.detail), loadFonts()])" in js
    assert '"(prefers-reduced-motion: reduce)"' in js
    assert "if (reduced) { render(1); return; }" in js
    css = _read("css/share.css")
    assert "@media (prefers-reduced-motion: reduce)" in css


def test_poster_exports_the_finished_frame_with_fallbacks():
    js = _read("js/share.js")
    assert "agentarena-battle-" in js and "canvas.toBlob(" in js
    # the export always draws t = 1 on its own canvas
    blob = js[js.index("function pngBlob") :]
    assert "t: 1 }" in blob[: blob.index("\n  }\n")]
    copy = js[js.index("function copyImage") :]
    assert 'new window.ClipboardItem({ "image/png": pngBlob() })' in copy
    assert copy.count("return download();") == 2  # no clipboard, and a blocked write
    assert "navigator.canShare({ files: [file] })" in js
    assert 'window.prompt("Copy this link:", url)' in js


def test_poster_colours_are_the_race_control_tokens():
    css = _read("css/main.css")
    light = css[css.index(":root") : css.index('[data-bs-theme="dark"] {')]
    dark = css[css.index('[data-bs-theme="dark"] {') :]
    themes = _node("S.THEMES") if shutil.which("node") else None
    if themes is None:
        pytest.skip("Node is not installed")
    for name, block in (("paper", light), ("graphite", dark)):
        t = themes[name]
        for token, key in (("--bg", "bg"), ("--ink", "ink"), ("--muted", "muted")):
            assert re.search(rf"{token}: {t[key]};", block, re.I), (name, token)
        for lane in "ABCD":
            assert re.search(rf"--lane-{lane.lower()}: {t['lanes'][lane]};", block, re.I)


# ---------- poster maths, in Node ----------


@needs_node
@pytest.mark.parametrize("task_id", [1, 2, 4, 9, 11, 13])
def test_split_adds_up_to_the_judges_score(client, task_id):
    battle_id, winner, body = _finished_battle(client, task_id)
    detail = {"battleId": battle_id, "winnerLabel": winner, "rows": []}
    poster = _node(f"S.buildPoster({json.dumps(detail)}, {json.dumps(body)}, null, 'h/battle/1')")
    rows = poster["rows"]
    assert [r["score"] for r in rows] == sorted((r["score"] for r in rows), reverse=True)
    if winner:
        assert rows[0]["label"] == winner
    for row in rows:
        part = row["part"]
        assert part is not None, f"lane {row['label']} split did not add up to {row['score']}"
        assert abs(part["correct"] + part["speed"] + part["cost"] - row["score"]) <= 0.3
        assert 0 <= part["speed"] <= 15 and 0 <= part["cost"] <= 15 and 0 <= part["correct"] <= 70


@needs_node
def test_poster_names_lanes_and_reads_the_vote(client):
    battle_id, winner, body = _finished_battle(client, 1, (1, 2))
    detail = {
        "battleId": battle_id,
        "winnerLabel": winner,
        "task": {"title": "x", "category": "math"},
        "rows": [{"label": "A", "name": "Model A"}, {"label": "B", "name": "Model B"}],
    }
    poster = _node(f"S.buildPoster({json.dumps(detail)}, {json.dumps(body)}, 'B', 'h/b')")
    assert {r["name"] for r in poster["rows"]} == {"Model A", "Model B"}
    assert poster["category"] == "Math" and poster["mode"] == "blind"
    # the battle is random: the judge may pick either lane, or neither
    assert poster["verdict"]["kind"] == {"B": "agree", "A": "split", None: "tie"}[winner]


@needs_node
def test_verdict_and_number_formats():
    got = _node(
        "[S.verdict('A', 'A'), S.verdict('A', 'B'), S.verdict(null, 'tie'), S.verdict('A', 'tie'),"
        " S.verdict('A', null), S.verdict('A', null, 'side'), S.verdict(null, 'A')]"
        ".map(function (v) { return v.kind; })"
    )
    # a tie on either side is not a split decision
    assert got == ["agree", "split", "agree", "tie", "none", "side", "tie"]
    assert _node("[S.fmtTime(2197), S.fmtTime(83450), S.fmtTime(null)]") == [
        "2.20s",
        "1:23.45",
        "–",
    ]
    assert _node("[S.fmtGap(6998, 2197), S.fmtGap(1000, 1500), S.fmtCost(0.000282)]") == [
        "+4.80s",
        "−0.50s",
        "$0.0003",
    ]
    assert _node("[S.SIZES.landscape, S.SIZES.portrait]") == [
        {"w": 1200, "h": 630},
        {"w": 1080, "h": 1350},
    ]


@needs_node
def test_a_lane_without_an_answer_earns_nothing():
    rows = [
        {
            "label": "A",
            "score": 100,
            "passed": True,
            "answered": True,
            "durationMs": 1000,
            "costUsd": 0.001,
        },
        {
            "label": "B",
            "score": 0,
            "passed": False,
            "answered": False,
            "durationMs": 500,
            "costUsd": 0.0001,
        },
    ]
    parts = _node(f"S.splitPoints({json.dumps(rows)})")
    assert parts["A"] == {"correct": 70, "speed": 15, "cost": 15}
    assert parts["B"] == {"correct": 0, "speed": 0, "cost": 0}
