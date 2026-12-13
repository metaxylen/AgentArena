"""Build the demo slides (T-602): docs/slides/agentarena-demo.pptx.

Needs python-pptx, which the app does not use:
    pip install python-pptx
    python scripts/build_slides.py
    soffice --headless --convert-to pdf --outdir docs/slides docs/slides/agentarena-demo.pptx

The numbers come from docs/demo-backend.md; update them there first.
"""

from pathlib import Path

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.util import Emu, Inches, Pt

ROOT = Path(__file__).resolve().parents[1]
SHOTS = ROOT / "docs" / "screenshots"
OUT = ROOT / "docs" / "slides" / "agentarena-demo.pptx"

INK = RGBColor(0x1B, 0x1F, 0x2A)
MUTED = RGBColor(0x5B, 0x63, 0x74)
ACCENT = RGBColor(0x4F, 0x46, 0xE5)
PANEL = RGBColor(0xEE, 0xF0, 0xF7)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
FONT = "Inter"

prs = Presentation()
prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
BLANK = prs.slide_layouts[6]


def text(slide, x, y, w, h, lines, size=20, color=INK, bold=False, align=PP_ALIGN.LEFT):
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    frame = box.text_frame
    frame.word_wrap = True
    for i, line in enumerate([lines] if isinstance(lines, str) else lines):
        para = frame.paragraphs[0] if i == 0 else frame.add_paragraph()
        para.alignment = align
        para.space_after = Pt(size * 0.6)
        run = para.add_run()
        run.text = line
        run.font.size, run.font.bold, run.font.name = Pt(size), bold, FONT
        run.font.color.rgb = color
    return box


def slide(title, kicker=None):
    s = prs.slides.add_slide(BLANK)
    bar = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, Inches(0.18), prs.slide_height)
    bar.fill.solid()
    bar.fill.fore_color.rgb = ACCENT
    bar.line.fill.background()
    if kicker:
        text(s, 0.7, 0.45, 11, 0.4, kicker.upper(), size=13, color=ACCENT, bold=True)
    text(s, 0.7, 0.75, 12, 0.9, title, size=34, bold=True)
    return s


def bullets(s, items, x=0.7, y=1.9, w=6.2, size=20):
    text(s, x, y, w, 5, ["• " + i for i in items], size=size)


def picture(s, name, x, y, w):
    s.shapes.add_picture(str(SHOTS / name), Inches(x), Inches(y), width=Inches(w))


def box(s, x, y, w, h, label, fill=PANEL, color=INK):
    shape = s.shapes.add_shape(
        MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h)
    )
    shape.fill.solid()
    shape.fill.fore_color.rgb = fill
    shape.line.color.rgb = ACCENT
    frame = shape.text_frame
    frame.word_wrap = True
    for i, line in enumerate(label.split("\n")):
        para = frame.paragraphs[0] if i == 0 else frame.add_paragraph()
        para.alignment = PP_ALIGN.CENTER
        run = para.add_run()
        run.text = line
        run.font.size, run.font.name = Pt(16 if i == 0 else 12), FONT
        run.font.bold = i == 0
        run.font.color.rgb = color
    return shape


def arrow(s, a, b):
    ax, ay = a.left + a.width, a.top + a.height // 2
    bx, by = b.left, b.top + b.height // 2
    if b.top > a.top + a.height:  # below: connect bottom to top
        ax, ay = a.left + a.width // 2, a.top + a.height
        bx, by = b.left + b.width // 2, b.top
    line = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Emu(ax), Emu(ay), Emu(bx), Emu(by))
    line.line.color.rgb = MUTED
    line.line.width = Pt(2)


# 1. Title
s = prs.slides.add_slide(BLANK)
bg = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, prs.slide_width, prs.slide_height)
bg.fill.solid()
bg.fill.fore_color.rgb = INK
bg.line.fill.background()
text(s, 0.9, 2.2, 11.5, 1.2, "AgentArena", size=60, color=WHITE, bold=True)
text(s, 0.9, 3.4, 11.5, 0.8, "A live arena where AI agents compete on real tasks", 26, WHITE)
text(
    s,
    0.9,
    5.2,
    11.5,
    1.2,
    [
        "SENG 461 Web Programming with Python and Git, Ankara Science University",
        "Alparslan Kılınç · Doruk Bayram Kılıç · Yiğit Burak Çetin",
    ],
    16,
    RGBColor(0xC7, 0xCB, 0xD6),
)

# 2. Problem
s = slide("Which model should do this task?", "Problem")
bullets(
    s,
    [
        "New models and agents every week, each with its own claims",
        "Benchmarks are averages; your task is one specific job",
        "Price and speed differ a lot between models that score alike",
        "Picking one is usually guesswork",
    ],
    w=11.5,
    size=24,
)

# 3. Solution
s = slide("Same task, several agents, side by side", "Solution")
bullets(
    s,
    [
        "Pick a task and 2 to 4 agents",
        "Watch every step stream live",
        "A judge scores correctness, speed, cost",
        "You vote blind; names revealed after",
        "Votes move a public Elo leaderboard",
    ],
    w=5.4,
    size=20,
)
picture(s, "demo-battle-voted-1440.jpg", 6.2, 1.8, 6.7)

# 4. The pages
s = slide("What you will see", "Demo")
for (name, label), x in zip(
    [
        ("theme-home-light-1440.jpg", "Home"),
        ("demo-arena-1440.jpg", "Arena"),
        ("theme-leaderboard-dark-1440.jpg", "Leaderboard, dark mode"),
    ],
    [0.7, 4.85, 9.0],
    strict=True,
):
    picture(s, name, x, 2.0, 3.9)
    text(s, x, 4.5, 3.9, 0.5, label, 16, MUTED, align=PP_ALIGN.CENTER)
NOTE = (
    "In the demo the battles are scripted and deterministic: no network, no API key. "
    "Real model calls are the stretch goal."
)
text(s, 0.7, 5.4, 12, 1, NOTE, 18, MUTED)

# 5. Architecture
s = slide("Architecture", "How it works")
browser = box(s, 0.7, 2.0, 2.6, 1.3, "Browser\nHTML, CSS, JS, Bootstrap")
pages = box(s, 4.2, 1.6, 2.8, 1.0, "Page routes\nJinja2 templates")
api = box(s, 4.2, 3.0, 2.8, 1.0, "JSON + SSE routes\nerrors as JSON")
store = box(s, 7.9, 3.0, 2.6, 1.0, "DemoStore\none lock")
gen = box(s, 7.9, 4.6, 2.6, 1.0, "Scripted battles\nseeded by battle id")
score = box(s, 10.8, 3.0, 2.2, 1.0, "Scoring\nand Elo")
file_ = box(s, 10.8, 4.6, 2.2, 1.0, "battles.json\nsaved on change")
for a, b in [(browser, pages), (browser, api), (api, store), (store, gen), (store, score)]:
    arrow(s, a, b)
arrow(s, score, file_)
text(
    s,
    0.7,
    6.0,
    12,
    0.8,
    "Flask app factory · Server-Sent Events with Last-Event-ID · temp file + os.replace for saving",
    16,
    MUTED,
)

# 6. Tech stack
s = slide("Tech stack", "Built with")
rows = [
    ("Backend", "Python 3.12, Flask 3.1, Jinja2, python-dotenv"),
    ("Live updates", "Server-Sent Events, read with EventSource"),
    ("Frontend", "HTML, CSS, plain JavaScript, Bootstrap 5.3 (vendored)"),
    ("Charts", "Hand-drawn SVG and canvas, no chart library"),
    ("Quality", "pytest, pytest-cov, Ruff, a frontend rule checker"),
    ("CI", "GitHub Actions on every PR; main needs a green run and a review"),
]
for i, (k, v) in enumerate(rows):
    text(s, 0.7, 1.9 + i * 0.75, 2.6, 0.6, k, 20, ACCENT, bold=True)
    text(s, 3.4, 1.9 + i * 0.75, 9.4, 0.6, v, 20)

# 7. Team
s = slide("Team and roles", "Who did what")
for i, (name, role) in enumerate(
    [
        ("Alparslan Kılınç", "Lead: repo setup, CI, contracts, releases, review of every PR"),
        ("Doruk Bayram Kılıç", "Backend: store, routes, live stream, scoring and Elo, API docs"),
        ("Yiğit Burak Çetin", "Frontend and content: pages, styles, task catalog, README, demo"),
    ]
):
    box(s, 0.7 + i * 4.15, 2.2, 3.9, 2.6, name + "\n" + role)

# 8. Git process
s = slide("How we worked with git", "Process")
bullets(
    s,
    [
        "One plan file: every task has an id, owner, deps and a verify command",
        "GitHub Flow: a short branch per task, a PR, one approval, green CI",
        "Issue claimed before work, plan line ticked in the PR",
        "Commit messages checked in CI: type(scope): text (T-xxx)",
        "Tagged releases per milestone, with a changelog",
    ],
    w=11.8,
    size=22,
)

# 9. Numbers
s = slide("By the numbers", "From the repo (docs/demo-backend.md)")
numbers = [
    ("453", "tests passing"),
    ("99.8%", "coverage, CI gate 90%"),
    ("22", "tasks in the catalog"),
    ("7", "agents"),
    ("22", "routes"),
    ("32", "merged PRs"),
]
for i, (n, label) in enumerate(numbers):
    x, y = 0.7 + (i % 3) * 4.15, 1.9 + (i // 3) * 2.3
    text(s, x, y, 3.9, 1.0, n, 54, ACCENT, bold=True)
    text(s, x, y + 1.15, 3.9, 0.6, label, 18, MUTED)

# 10. Lessons
s = slide("What we learned", "Lessons")
bullets(
    s,
    [
        "Cutting scope early (plan v1.1) is what made a working demo possible",
        "Written contracts between areas let three people work in parallel",
        "Small PRs with a CI gate kept main always runnable",
        "A deterministic demo is easier to test and to present than live calls",
    ],
    w=11.8,
    size=22,
)

# 11. Questions
s = prs.slides.add_slide(BLANK)
bg = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, prs.slide_width, prs.slide_height)
bg.fill.solid()
bg.fill.fore_color.rgb = INK
bg.line.fill.background()
text(s, 0.9, 2.8, 11.5, 1.2, "Thank you. Questions?", size=48, color=WHITE, bold=True)
text(s, 0.9, 4.1, 11.5, 0.6, "github.com/metaxylen/AgentArena", 22, RGBColor(0xC7, 0xCB, 0xD6))

OUT.parent.mkdir(parents=True, exist_ok=True)
prs.save(OUT)
print(OUT)
