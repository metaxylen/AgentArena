"""Build the demo slides (T-602, T-602-B): docs/slides/agentarena-demo.pptx.

The deck looks like the product: the graphite theme of main.css, the lane colours, real
screenshots from docs/screenshots/, and headings in the vendored Barlow Condensed and
JetBrains Mono. A projector laptop will not have those fonts, so headings, labels and big
numbers are rendered to transparent PNGs with Pillow; body text stays editable (Arial).

Needs python-pptx (it pulls in Pillow) next to the app's dev requirements:
    pip install -r requirements-dev.txt python-pptx
    python scripts/build_slides.py
    soffice --headless --convert-to pdf --outdir docs/slides docs/slides/agentarena-demo.pptx

Counts of routes, tasks, agents and tests are read from the code when the deck is built,
and the scoring table is a real scripted battle. Coverage and the GitHub numbers are in
MEASURED below, each with the command that produced it; re-run those before a demo.
"""

import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
SHOTS = ROOT / "docs" / "screenshots"
FONTS = ROOT / "src" / "frontend" / "static" / "fonts"
OUT = ROOT / "docs" / "slides" / "agentarena-demo.pptx"
TMP = Path(tempfile.mkdtemp(prefix="aa-slides-"))

# Measured on 2026-12-13 on release/demo-integration (#167).
MEASURED = {
    "coverage": "99.7%",  # python -m pytest -q --cov=src  ->  TOTAL 2159 statements, 99.68%
    "prs": 75,  # gh api "search/issues?q=repo:metaxylen/AgentArena+is:pr" --jq .total_count
    "prs_merged": 41,  # the same query with +is:merged
    "issues": 93,  # gh api "search/issues?q=repo:metaxylen/AgentArena+is:issue" --jq .total_count
}

# Dark tokens of src/frontend/static/css/main.css ([data-bs-theme="dark"]).
HEX = {
    "bg": "0F1012",
    "surface": "16171A",
    "surface2": "1C1D21",
    "ink": "ECEDEF",
    "ink2": "C9CBD0",
    "muted": "9B9EA7",
    "faint": "62656D",
    "border": "25272B",
    "strong": "34363C",
    "a": "5E8EFF",
    "b": "FF8B3D",
    "c": "EBC03A",
    "d": "F26AAE",
    "good": "3FD68A",
    "bad": "FF6B6B",
}
COL = {k: RGBColor.from_string(v) for k, v in HEX.items()}
LANES = ["a", "b", "c", "d"]
BODY = "Arial"
DPI = 300
TOTAL = 12

BARLOW = FONTS / "barlow-condensed-latin-700-normal.woff2"
MONO = FONTS / "jetbrains-mono-latin-wght-normal.woff2"

prs = Presentation()
prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
BLANK = prs.slide_layouts[6]
W, H = 13.333, 7.5
_files = 0


# ---------------------------------------------------------------- measured facts


def facts():
    from src.api import create_app

    rules = [r for r in create_app().url_map.iter_rules() if r.endpoint != "static"]
    api = [r for r in rules if r.rule.startswith("/api")]
    tasks = json.loads((ROOT / "data" / "tasks.json").read_text("utf-8"))
    agents = json.loads((ROOT / "data" / "agents.json").read_text("utf-8"))
    out = subprocess.run(
        [sys.executable, "-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    last = out.strip().splitlines()[-1]  # "912/913 tests collected (1 deselected) in 0.8s"
    return {
        "routes": len(rules),
        "api": len(api),
        "pages": len(rules) - len(api),
        "tasks": len(tasks),
        "agents": len(agents),
        "tests": int(last.split("/")[0].split()[0]),
        "test_files": len(list((ROOT / "tests").glob("test_*.py"))),
    }


def correctness(score):
    """1 or 0 from the task's check; the judge's score out of 10 on judge-only tasks."""
    if score["check_passed"] is not None:
        return 1.0 if score["check_passed"] else 0.0
    return min(max((score["judge_score"] or 0) / 10, 0.0), 1.0)


def scoring_example(task_id=2):
    """One real scripted battle, side by side so the names show, split into 70/15/15."""
    os.environ.update({"BATTLES_FILE": "", "STREAM_TIME_SCALE": "0"})
    from src.api import create_app
    from src.api.config import TestConfig

    client = create_app(TestConfig).test_client()
    body = {"task_id": task_id, "agent_ids": [1, 2, 3, 4], "mode": "side"}
    battle_id = client.post("/api/battles", json=body).get_json()["battle_id"]
    list(client.get(f"/api/battles/{battle_id}/stream").response)
    state = client.get(f"/api/battles/{battle_id}").get_json()
    runs = state["participants"]
    right = [p for p in runs if p["score"]["final_score"] > 0]
    fastest = min(p["duration_ms"] for p in right)
    cheapest = min(p["cost_usd"] for p in right)
    rows = []
    for p in runs:
        ok = p["score"]["final_score"] > 0
        speed = 15 * fastest / p["duration_ms"] if ok else 0.0
        cost = 15 * cheapest / p["cost_usd"] if ok else 0.0
        rows.append(
            {
                "lane": p["label"],
                "name": p["display_name"],
                "time": p["duration_ms"] / 1000,
                "correct": 70 * correctness(p["score"]) if ok else 0.0,
                "speed": speed,
                "cost": cost,
                "final": p["score"]["final_score"],
            }
        )
    rows.sort(key=lambda r: -r["final"])
    return state["battle"]["task"]["title"], rows


# ---------------------------------------------------------------- drawing helpers


def text_png(text, font, pt, color, weight=None, tracking=0.0):
    """Render one line to a transparent PNG; return (path, width in, height in)."""
    px = round(pt * DPI / 72)
    f = ImageFont.truetype(str(font), px)
    if weight:
        f.set_variation_by_axes([weight])
    ascent, descent = f.getmetrics()
    gap = tracking * px
    width = sum(f.getlength(ch) for ch in text) + gap * max(len(text) - 1, 0)
    img = Image.new("RGBA", (math.ceil(width) + 4, ascent + descent), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    rgb = tuple(int(HEX[color][i : i + 2], 16) for i in (0, 2, 4))
    x = 0.0
    for ch in text:
        draw.text((x, 0), ch, font=f, fill=(*rgb, 255))
        x += f.getlength(ch) + gap
    global _files
    _files += 1
    path = TMP / f"t{_files}.png"
    img.save(path)
    return path, img.width / DPI, img.height / DPI


def label(s, text, x, y, pt, color="ink", font=BARLOW, weight=None, tracking=0.0, **kw):
    """Place one rendered line at (x, y); it shrinks to max_w so nothing overflows."""
    max_w, align = kw.get("max_w"), kw.get("align", "left")
    path, w, h = text_png(text, font, pt, color, weight, tracking)
    if max_w and w > max_w:
        smaller = pt * max_w / w * 0.98
        return label(s, text, x, y, smaller, color, font, weight, tracking, **kw)
    if align == "right":
        x -= w
    elif align == "center":
        x -= w / 2
    s.shapes.add_picture(str(path), Inches(x), Inches(y), width=Inches(w))
    return w, h


def mono(s, text, x, y, pt=11, color="muted", weight=500, upper=True, **kw):
    text = text.upper() if upper else text
    return label(s, text, x, y, pt, color, MONO, weight, 0.08, **kw)


def rect(s, x, y, w, h, fill=None, line=None):
    r = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    if fill is None:
        r.fill.background()
    else:
        r.fill.solid()
        r.fill.fore_color.rgb = fill
    if line is None:
        r.line.fill.background()
    else:
        r.line.color.rgb = line
        r.line.width = Pt(0.75)
    r.shadow.inherit = False
    return r


def panel(s, x, y, w, h, accent=None):
    rect(s, x, y, w, h, COL["surface"], COL["border"])
    if accent:
        rect(s, x, y, w, 0.05, COL[accent])


def body(s, x, y, w, h, lines, pt=15, color="ink2", spacing=0.35, bold=False):
    box = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    frame = box.text_frame
    frame.word_wrap = True
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    for i, line in enumerate([lines] if isinstance(lines, str) else lines):
        para = frame.paragraphs[0] if i == 0 else frame.add_paragraph()
        para.alignment = PP_ALIGN.LEFT
        para.space_after = Pt(pt * spacing)
        run = para.add_run()
        run.text = line
        run.font.size, run.font.name, run.font.bold = Pt(pt), BODY, bold
        run.font.color.rgb = COL[color]
    return box


def picture(s, image, x, y, w, crop=None):
    """A screenshot in a 1 px frame; crop=(left, top, width, height) in source pixels."""
    src = SHOTS / image
    if crop:
        global _files
        _files += 1
        cut = TMP / f"c{_files}.jpg"
        left, top, cw, ch = crop
        with Image.open(src) as im:
            im.convert("RGB").crop((left, top, left + cw, top + ch)).save(cut, quality=90)
        src = cut
    with Image.open(src) as im:
        h = w * im.height / im.width
    rect(s, x - 0.015, y - 0.015, w + 0.03, h + 0.03, COL["strong"])
    s.shapes.add_picture(str(src), Inches(x), Inches(y), width=Inches(w))
    return h


def arrow(s, x1, y1, x2, y2):
    line = s.shapes.add_connector(
        MSO_CONNECTOR.STRAIGHT, Inches(x1), Inches(y1), Inches(x2), Inches(y2)
    )
    line.line.color.rgb = COL["faint"]
    line.line.width = Pt(1.5)
    ln = line.line._get_or_add_ln()
    ln.append(ln.makeelement(qn("a:tailEnd"), {"type": "triangle", "w": "med", "len": "med"}))


def checker(s, y, h, x=0.0, w=W, rows=2):
    """The chequered band of the result poster."""
    size = h / rows
    for r in range(rows):
        for c in range(math.ceil(w / size)):
            if (r + c) % 2 == 0:
                rect(s, x + c * size, y + r * size, min(size, w - c * size), size, COL["ink"])


def lane_chip(s, x, y, letter, lane, size=0.34):
    rect(s, x, y, size, size, COL[lane])
    label(s, letter, x + size / 2, y + size * 0.02, size * 62, "bg", align="center")


def kicker(s, text, color):
    rect(s, 0.6, 0.67, 0.1, 0.1, COL[color])
    mono(s, text, 0.8, 0.62, 11, color, weight=600)


def new_slide(title=None, kick=None, color="a", notes=""):
    s = prs.slides.add_slide(BLANK)
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = COL["bg"]
    for i, lane in enumerate(LANES):  # the livery stripe
        rect(s, i * W / 4, 0, W / 4, 0.06, COL[lane])
    if kick:
        kicker(s, kick, color)
    if title:
        label(s, title.upper(), 0.6, 0.92, 46, max_w=12.1)
        n = len(prs.slides)
        mono(s, "AgentArena", 0.6, 7.06, 9, "faint")
        mono(s, f"{n:02d} / {TOTAL}", W - 0.6, 7.06, 9, "faint", align="right")
    s.notes_slide.notes_text_frame.text = notes
    return s


# ---------------------------------------------------------------- slides

F = facts()
TASK_TITLE, EXAMPLE = scoring_example()

# 1. Title
s = new_slide(notes="Alparslan, 0:00. 'AgentArena: same task, four AI agents, one finish line.'")
checker(s, 0.06, 0.36)
mono(s, "SENG 461 · Web Programming with Python and Git", 0.75, 1.05, 12)
label(s, "AGENTARENA", 0.7, 1.45, 100, max_w=5.5)
label(s, "SAME TASK.", 0.75, 3.15, 40)
label(s, "FOUR AGENTS.", 0.75, 3.8, 40)
label(s, "ONE FINISH LINE.", 0.75, 4.45, 40, "muted")
for i, lane in enumerate(LANES):
    lane_chip(s, 0.78 + i * 0.46, 5.45, "ABCD"[i], lane)
body(
    s,
    0.75,
    6.1,
    5.6,
    0.9,
    [
        "Alparslan Kılınç · Doruk Bayram Kılıç · Yiğit Burak Çetin",
        "Ankara Science University · December 2026",
    ],
    13,
    "muted",
    0.25,
)
picture(s, "demo/04-race.jpg", 6.55, 1.3, 6.2, crop=(40, 150, 1060, 662))
mono(s, "Live race · four agents · blind lanes", 6.55, 5.3, 10, "faint")

# 2. Problem
s = new_slide("Picking a model is guesswork", "The problem", "a", "Alparslan, 0:20.")
items = [
    ("01", "A new model every week", "Each one launches with its own claim to be the best."),
    ("02", "Benchmarks are averages", "Your task is one specific job, not the average job."),
    (
        "03",
        "Speed and price differ",
        "Models that score alike differ several times over in time and cost.",
    ),
]
for i, (num, title, text) in enumerate(items):
    x = 0.6 + i * 4.1
    panel(s, x, 2.1, 3.85, 2.75, LANES[i])
    label(s, num, x + 0.3, 2.35, 36, LANES[i], MONO, 600)
    label(s, title.upper(), x + 0.3, 3.2, 26, max_w=3.3)
    body(s, x + 0.3, 3.85, 3.3, 0.9, text, 14)
label(s, "SO WE RACE THEM.", 0.6, 5.25, 40)
body(
    s,
    0.6,
    6.05,
    11.5,
    0.6,
    "Same task, live, side by side. A judge scores every answer, the crowd votes blind, "
    "and the votes rank the agents.",
    16,
    "muted",
)

# 3. Demo flow
s = new_slide(
    "The demo in five moments",
    "Demo flow · press Q for a quick battle",
    "b",
    "Alparslan, 0:50; then Yiğit drives the live demo from 1:10 to 4:55.",
)
moments = [
    (
        "demo/03-start-lights.jpg",
        (20, 40, 960, 600),
        "Start lights",
        "Five lights, then go. The race clock starts at 0:00.0 on lights out.",
        "a",
    ),
    (
        "demo/04-race.jpg",
        (40, 150, 1060, 662),
        "Live race",
        "The tower re-sorts as lanes overtake. Tools, tokens and cost stream live.",
        "b",
    ),
    (
        "demo/05-verdict.jpg",
        (290, 240, 840, 525),
        "Verdict",
        "The judge reads the classification out, last place first.",
        "c",
    ),
    (
        "demo/07-reveal.jpg",
        (0, 60, 1200, 750),
        "Blind vote",
        "Vote 1 to 4 without names. Then the names flip and Elo counts.",
        "d",
    ),
    (
        "demo/09-leaderboard-arrival.jpg",
        (40, 80, 1320, 825),
        "Board moves",
        "The leaderboard says what your vote changed, and re-sorts.",
        "good",
    ),
]
tw = 2.3
rect(s, 0.6, 2.32, 12.13, 0.02, COL["strong"])
for i, (img, crop, title, text, color) in enumerate(moments):
    x = 0.6 + i * (tw + 0.157)
    rect(s, x, 2.2, 0.26, 0.26, COL[color])
    label(s, str(i + 1), x + 0.13, 2.2, 17, "bg", align="center")
    picture(s, img, x, 2.75, tw, crop=crop)
    label(s, title.upper(), x, 4.35, 24, max_w=tw)
    body(s, x, 4.95, tw, 1.3, text, 13)
checker(s, 2.17, 0.32, x=12.73 - 0.32, w=0.32)
body(
    s,
    0.6,
    6.35,
    12,
    0.5,
    "All of it runs offline: scripted battles, vendored fonts, no API key. Under reduced "
    "motion every moment shows its end state.",
    13,
    "muted",
)

# 4. UI moments
s = new_slide(
    "Around the race",
    "UI moments",
    "c",
    "Fallback if the app does not start: walk the five moments, then these.",
)
grid = [
    ("demo/08-poster.jpg", (200, 100, 1080, 675), "Result poster: judge vs crowd"),
    ("wowboard/agent-card-dark.jpg", None, "Agent card: Elo over time"),
    ("stats/matrix-dark.jpg", None, "Head-to-head win matrix"),
    ("s04-replay/replay-dark-1440.jpg", None, "Replay at 0.25x to 8x"),
    ("s03-visitor-tasks/task-new-dark-1440.jpg", None, "Visitors bring their own task"),
    ("demo/12-history-light.jpg", (0, 0, 1440, 900), "History, paper theme"),
]
gw = 3.65
for i, (img, crop, cap) in enumerate(grid):
    x = 0.6 + (i % 3) * (gw + 0.59)
    y = 1.72 + (i // 3) * 2.62
    ch = picture(s, img, x, y, gw, crop=crop)
    mono(s, cap, x, y + ch + 0.1, 10, max_w=gw)

# 5. Architecture
s = new_slide(
    "Architecture",
    "How it works",
    "a",
    "Doruk, 4:55. The two-minute backend talk from docs/demo-backend.md.",
)
panel(s, 0.6, 2.3, 2.35, 2.6, "a")
label(s, "BROWSER", 0.85, 2.5, 24)
body(
    s,
    0.85,
    3.1,
    1.95,
    1.7,
    ["HTML, CSS, plain JS", "Bootstrap, vendored", "SVG and canvas charts", "EventSource"],
    12,
    spacing=0.3,
)
routes = [
    ("PAGES", f"{F['pages']} routes, Jinja2"),
    ("JSON API", f"{F['api']} routes, errors as JSON"),
    ("SSE STREAM", "resumes with Last-Event-ID"),
    ("ACCOUNTS", "hashed passwords, CSRF"),
]
for i, (name, sub) in enumerate(routes):
    y = 1.85 + i * 0.92
    panel(s, 3.55, y, 2.6, 0.78)
    label(s, name, 3.75, y + 0.08, 17)
    body(s, 3.75, y + 0.45, 2.3, 0.3, sub, 11, "muted")
    arrow(s, 2.95, 3.6, 3.55, y + 0.39)
    arrow(s, 6.15, y + 0.39, 6.85, 2.48)
panel(s, 6.85, 1.85, 2.55, 1.25, "c")
label(s, "DEMOSTORE", 7.05, 2.03, 20)
body(s, 7.05, 2.55, 2.2, 0.5, "battles, votes, history; one lock", 11, "muted")
panel(s, 6.85, 3.55, 2.55, 1.35, "c")
label(s, "SCORING", 7.05, 3.72, 20)
body(s, 7.05, 4.22, 2.25, 0.7, "70/15/15, Elo, intervals, Bradley-Terry", 11, "muted")
arrow(s, 8.12, 3.1, 8.12, 3.55)
panel(s, 10.05, 1.85, 2.68, 1.25, "a")
label(s, "ENGINE=DEMO", 10.25, 2.03, 20)
body(s, 10.25, 2.55, 2.35, 0.5, "scripted battles, seeded by id", 11, "muted")
panel(s, 10.05, 3.55, 2.68, 1.35, "b")
label(s, "ENGINE=REAL", 10.25, 3.72, 20)
body(s, 10.25, 4.22, 2.35, 0.7, "runner, agent loop, tools, judge; mock models", 11, "muted")
arrow(s, 9.4, 2.3, 10.05, 2.48)
arrow(s, 9.4, 2.75, 10.05, 4.1)
stores = [
    ("instance/battles.json", "battles, votes, visitor tasks"),
    ("instance/users.json", "accounts"),
    ("data/*.json", f"{F['tasks']} tasks, {F['agents']} agents, seed"),
]
for i, (name, sub) in enumerate(stores):
    x = 3.55 + i * 3.1
    rect(s, x, 5.5, 2.85, 0.85, COL["surface2"], COL["strong"])
    mono(s, name, x + 0.2, 5.62, 11, "ink2", upper=False, max_w=2.5)
    body(s, x + 0.2, 5.98, 2.5, 0.3, sub, 11, "muted")
arrow(s, 8.12, 4.9, 8.12, 5.5)
body(
    s,
    0.6,
    5.55,
    2.6,
    0.9,
    f"{F['routes']} routes in one Flask app factory; text responses are gzipped.",
    12,
    "muted",
)

# 6. Scoring
s = new_slide(
    "Score = 70 / 15 / 15",
    "Scoring",
    "c",
    "Doruk. The table is computed by the build script from a real scripted battle.",
)
x = 0.6
for name, pts, lane in [("CORRECTNESS", 70, "a"), ("SPEED", 15, "b"), ("COST", 15, "c")]:
    w = 12.13 * pts / 100
    rect(s, x, 1.95, w - 0.04, 0.62, COL[lane])
    label(s, f"{name} {pts}", x + 0.15, 2.03, 24, "bg", max_w=w - 0.3)
    x += w
body(
    s,
    0.6,
    2.8,
    7.4,
    0.9,
    "Correctness: 1 or 0 from the task's check (exact, numeric, contains, regex), or the "
    "judge's score out of 10 on open tasks. Speed and cost go only to answers with any "
    "correctness: the best gets 15, the others best divided by their own.",
    13,
)
mono(s, "A real scripted battle", 0.6, 4.0, 11)
label(s, TASK_TITLE.upper(), 0.6, 4.25, 22, max_w=7.4)
for name, cx in [
    ("Agent", 0.75),
    ("Time", 3.95),
    ("Correct", 5.0),
    ("Speed", 5.95),
    ("Cost", 6.9),
    ("Final", 7.95),
]:
    mono(s, name, cx, 4.8, 9, "faint", align="left" if name == "Agent" else "right")
for i, r in enumerate(EXAMPLE):
    y = 5.07 + i * 0.4
    rect(s, 0.6, y - 0.04, 7.4, 0.36, COL["surface"] if i % 2 == 0 else COL["bg"])
    rect(s, 0.6, y - 0.04, 0.05, 0.36, COL[LANES["ABCD".index(r["lane"])]])
    body(s, 0.75, y, 2.6, 0.3, r["name"], 12, "ink")
    for value, cx in [
        (f"{r['time']:.2f}s", 3.95),
        (f"{r['correct']:.1f}", 5.0),
        (f"{r['speed']:.1f}", 5.95),
        (f"{r['cost']:.1f}", 6.9),
    ]:
        mono(s, value, cx, y + 0.03, 10, "ink2", upper=False, align="right")
    mono(
        s, f"{r['final']:.1f}", 7.95, y + 0.01, 12, "good" if i == 0 else "ink", 700, align="right"
    )
picture(s, "demo/05-verdict.jpg", 8.55, 2.95, 4.18, crop=(290, 240, 840, 525))
body(
    s,
    8.55,
    5.7,
    4.18,
    0.9,
    "A fast wrong answer earns nothing for speed: speed and cost only rank the answers "
    "that are right.",
    12,
    "muted",
)

# 7. Ranking
s = new_slide(
    "Who is actually best?",
    "Ranking from blind votes",
    "d",
    "Doruk, 6:30. The long answers are in the Q&A of docs/demo-script.md.",
)
cards = [
    (
        "ELO",
        "a",
        [
            "Online: updated after every vote, K = 16 per pair.",
            "Cheap and live, so the board moves on screen.",
            "Depends on the order of the games.",
        ],
    ),
    (
        "BRADLEY-TERRY",
        "b",
        [
            "P(i beats j) = p_i / (p_i + p_j), fit on all games at once.",
            "Maximum likelihood (Hunter's MM): order-free.",
            "What LMArena ranks with today.",
        ],
    ),
    (
        "95% INTERVAL",
        "c",
        [
            "Bootstrap: 200 resamples of the games, fixed seed.",
            "Whiskers that overlap cannot be told apart yet.",
            "Rank column: best to worst place allowed.",
        ],
    ),
]
for i, (name, lane, lines) in enumerate(cards):
    x = 0.6 + i * 4.1
    panel(s, x, 1.95, 3.85, 2.35, lane)
    label(s, name, x + 0.25, 2.12, 26, lane, max_w=3.4)
    body(s, x + 0.25, 2.75, 3.4, 1.5, lines, 12.5, spacing=0.3)
picture(s, "stats/leaderboard-dark.jpg", 0.6, 4.6, 7.6, crop=(40, 360, 1360, 400))
body(
    s,
    8.75,
    4.6,
    3.98,
    1.9,
    [
        "Elo moves when you vote; Bradley-Terry checks it without the order; the interval "
        "says how sure we are.",
        "A fresh install starts from a seeded record, shaded on the Elo chart.",
    ],
    12.5,
    "muted",
    0.4,
)

# 8. Engine and security
s = new_slide("Real engine, reviewed", "Engine and security", "b", "Alparslan, 7:00.")
mono(s, "ENGINE=real · AGENTARENA_MODE=mock", 0.6, 1.8, 11, "b")
chain = [
    ("RUNNER", "one thread per agent", "a"),
    ("AGENT LOOP", "step, time and token limits", "b"),
    ("TOOLS", "calculator, file reader, python_exec", "c"),
    ("JUDGE", "deterministic checks first, rubric second", "d"),
    ("SCORING", "the same 70/15/15 as the demo", "good"),
]
for i, (name, sub, lane) in enumerate(chain):
    y = 2.15 + i * 0.86
    panel(s, 0.6, y, 4.9, 0.68)
    rect(s, 0.6, y, 0.05, 0.68, COL[lane])
    label(s, name, 0.85, y + 0.1, 18)
    body(s, 2.45, y + 0.22, 2.95, 0.4, sub, 11.5, "muted")
    if i:
        arrow(s, 1.3, y - 0.18, 1.3, y)
findings = [
    (
        "FIXED",
        "bad",
        "Code could read the app's .env",
        "a PEP 578 audit hook refuses files outside its folder",
    ),
    (
        "FIXED",
        "bad",
        "os.kill(parent) could stop the server",
        "signals, new processes, sockets and ctypes are refused",
    ),
    (
        "FIXED",
        "bad",
        "A print loop could flood memory",
        "output goes to a temp file capped at 10 MB",
    ),
    ("CHECKED", "good", "File reader escapes", "'..', absolute paths and symlinks are refused"),
    (
        "CHECKED",
        "good",
        "Judge prompt injection",
        "answers are escaped as data; checks decide 70 points",
    ),
]
mono(s, "Security review · docs/security.md", 6.0, 1.8, 11)
for i, (tag, color, title, fix) in enumerate(findings):
    y = 2.15 + i * 0.86
    panel(s, 6.0, y, 6.73, 0.68)
    rect(s, 6.15, y + 0.2, 0.95, 0.28, None, COL[color])
    mono(s, tag, 6.625, y + 0.235, 9, color, 700, align="center")
    body(s, 7.3, y + 0.1, 5.3, 0.3, title, 12.5, "ink")
    body(s, 7.3, y + 0.38, 5.3, 0.3, fix, 11, "muted")
body(
    s,
    0.6,
    6.5,
    12.1,
    0.4,
    "Mock models by default: offline, free and deterministic. Not an OS sandbox, so "
    "ENGINE=real runs on 127.0.0.1 only.",
    12,
    "muted",
)

# 9. Testing and process
s = new_slide(
    "Measured, not claimed",
    "Testing and process",
    "good",
    "Alparslan, 7:40. Measured on 2026-12-13; re-run before the demo.",
)
tiles = [
    (str(F["tests"]), "tests passing", "good"),
    (MEASURED["coverage"], "coverage · CI gate 90%", "a"),
    (str(F["test_files"]), "test files · Node runs the UI logic", "b"),
    (str(F["routes"]), f"routes · {F['api']} JSON, {F['pages']} pages", "c"),
    (str(MEASURED["prs"]), f"pull requests · {MEASURED['prs_merged']} merged", "d"),
    (str(MEASURED["issues"]), "issues · each tied to a plan id", "strong"),
]
for i, (num, cap, color) in enumerate(tiles):
    x = 0.6 + (i % 3) * 4.1
    y = 1.95 + (i // 3) * 1.75
    panel(s, x, y, 3.85, 1.5)
    rect(s, x, y, 0.05, 1.5, COL[color])
    label(s, num, x + 0.3, y + 0.1, 54)
    mono(s, cap, x + 0.3, y + 1.1, 9.5, max_w=3.4)
body(
    s,
    0.6,
    5.6,
    12.1,
    1.2,
    [
        "Every merge: ruff, ruff format, pytest with a 90% coverage floor, a frontend rule "
        "checker (no CDN, no build step, no chart library) and commit message rules.",
        "One plan file: every task has an id, an owner, dependencies and a verify command. "
        "Branch, pull request, review, green CI.",
    ],
    12.5,
    spacing=0.4,
)

# 10. Team
s = new_slide("Team", "Who did what", "a", "Alparslan, 8:50.")
team = [
    ("Alparslan Kılınç", "Lead", "Repo setup, CI, contracts, agent engine, releases", "a"),
    (
        "Doruk Bayram Kılıç",
        "Backend · src/api",
        "Store, routes, live stream, scoring and ranking, API docs",
        "b",
    ),
    (
        "Yiğit Burak Çetin",
        "Frontend · src/frontend",
        "Pages, task catalog, README, demo script",
        "c",
    ),
]
for i, (name, area, role, lane) in enumerate(team):
    x = 0.6 + i * 4.1
    panel(s, x, 2.1, 3.85, 3.4, lane)
    lane_chip(s, x + 0.3, 2.45, "ABC"[i], lane, 0.5)
    # Barlow's latin subset has no Turkish İ or Ğ, so the names stay in editable Arial.
    body(s, x + 0.3, 3.2, 3.3, 0.5, name, 22, "ink", bold=True)
    mono(s, area, x + 0.3, 3.85, 10, lane, max_w=3.3)
    body(s, x + 0.3, 4.3, 3.3, 1.1, role, 13.5)

# 11. What's next
s = new_slide("What's next", "Roadmap", "d", "Alparslan, 9:10.")
nxt = [
    ("Merge the feature PRs to main", "in stack order, as listed in #167"),
    ("Releases v0.3.0 to v1.0.0", "a changelog per milestone, then the 1.0 tag"),
    ("Real-model smoke run", "free tiers only: Gemini, Groq, OpenRouter (T-505)"),
    ("Web search tool", "a free-tier provider, off by default (S-01)"),
    ("Rehearsal", "two clean runs under 10 minutes, one with Wi-Fi off (T-603)"),
]
for i, (title, sub) in enumerate(nxt):
    y = 1.95 + i * 0.86
    rect(s, 0.6, y, 12.13, 0.72, COL["surface"] if i % 2 == 0 else COL["bg"])
    mono(s, f"P{i + 1}", 0.85, y + 0.2, 14, (LANES + ["good"])[i], 700)
    label(s, title.upper(), 1.7, y + 0.12, 24, max_w=5.1)
    body(s, 7.0, y + 0.24, 5.6, 0.35, sub, 13, "muted")

# 12. Questions
s = new_slide(notes="All. Use the Q&A section of docs/demo-script.md.")
checker(s, 0.06, 0.36)
label(s, "THANK YOU.", 0.75, 1.9, 96)
label(s, "QUESTIONS?", 0.75, 3.45, 96, "muted")
for i, lane in enumerate(LANES):
    rect(s, 0.78 + i * 0.6, 5.3, 0.5, 0.08, COL[lane])
mono(s, "github.com/metaxylen/AgentArena", 0.75, 5.65, 16, "ink2", upper=False)
mono(s, "Q&A notes: docs/demo-script.md", 0.75, 6.15, 11, "faint")
picture(s, "wowshare/poster-portrait-graphite.png", 9.15, 0.8, 3.55)

# Arial for every script slot of the editable text, so no theme font sneaks in.
for slide in prs.slides:
    for shape in slide.shapes:
        if not shape.has_text_frame:
            continue
        for para in shape.text_frame.paragraphs:
            for run in para.runs:
                rpr = run._r.get_or_add_rPr()
                for tag in ("a:ea", "a:cs"):
                    el = rpr.find(qn(tag))
                    if el is None:
                        el = rpr.makeelement(qn(tag), {})
                        rpr.append(el)
                    el.set("typeface", BODY)

assert len(prs.slides) == TOTAL, len(prs.slides)
OUT.parent.mkdir(parents=True, exist_ok=True)
prs.save(OUT)
print(OUT)
print(F)
