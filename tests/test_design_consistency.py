"""Design consistency pass (R-05 on top of T-508): one type scale, one page header, one form
field, one focus ring, one table style and no stylesheet rule that no page uses.

These pin the shared pieces in main.css and keep page stylesheets from growing their own
copies again.
"""

import re
from pathlib import Path

import pytest

from tests.demo_helpers import make_battle

FRONTEND = Path(__file__).resolve().parent.parent / "src" / "frontend"
STATIC = FRONTEND / "static"
TEMPLATES = FRONTEND / "templates"

# class names that the scripts build from a prefix and a value, so a plain search misses them
DYNAMIC_PREFIXES = ("lane-", "lane-dot-", "part-", "podium-p", "bc-vbar-", "lb-rank-", "is-")


def _read(rel):
    return (STATIC / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


def _rule(css, selector):
    start = css.index(selector + " {")
    return css[start : css.index("}", start)]


def _sources():
    parts = [p.read_text(encoding="utf-8") for p in TEMPLATES.glob("*.html")]
    parts += [p.read_text(encoding="utf-8") for p in (STATIC / "js").glob("*.js")]
    return "\n".join(parts)


# main.css is left out while the calm UI pieces (T-513 to T-518) convert one page each: it is the
# shared kit, so a rule can wait for its first page or lose its last one. T-519 restores it.
@pytest.mark.parametrize(
    "css_file", sorted(p.name for p in (STATIC / "css").glob("*.css") if p.name != "main.css")
)
def test_every_class_in_a_stylesheet_is_used_by_a_page(css_file):
    css = re.sub(r"/\*.*?\*/", "", _read(f"css/{css_file}"), flags=re.S)
    css = re.sub(r"url\([^)]*\)", "", css)
    src = _sources()
    unused = []
    for name in sorted(set(re.findall(r"\.([a-zA-Z][\w-]*)", css))):
        if re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", src):
            continue
        if name.startswith(DYNAMIC_PREFIXES):
            continue
        unused.append(name)
    assert unused == [], f"{css_file}: no template or script uses {unused}"


def test_type_scale_tokens_drive_the_shared_type():
    css = _read("css/main.css")
    root = css[css.index(":root {") : css.index('[data-bs-theme="dark"] {')]
    for token in ("--fs-label", "--fs-xs", "--fs-sm", "--fs-body", "--fs-data", "--fs-hero"):
        assert token + ":" in root
    for token in ("--fs-card-title", "--fs-section", "--fs-title"):
        assert token + ":" in root
    assert "--gap-panel: var(--sp-4);" in root
    assert "font-size: var(--fs-title);" in _rule(css, ".aa-title")
    assert "font-size: var(--fs-section);" in _rule(css, ".aa-section-title")
    assert "font-size: var(--fs-label);" in _rule(css, ".aa-eyebrow")


def test_nothing_in_the_shared_stylesheet_is_under_13px():
    css = _read("css/main.css")
    for token in ("--fs-label", "--fs-xs"):
        assert token + ": 0.8125rem;" in css
    literal = re.findall(r"font-size:\s*([0-9.]+)rem", css)
    assert [size for size in literal if float(size) * 16 < 13] == []


@pytest.mark.parametrize(
    "path",
    ["/arena", "/compare", "/leaderboard", "/history", "/tasks", "/about", "/no-such-page"],
)
def test_every_catalog_page_opens_with_the_shared_header(client, path):
    html = client.get(path).get_data(as_text=True)
    head = html[html.index('<header class="aa-pagehead') :]
    head = head[: head.index("</header>")]
    assert 'class="aa-eyebrow"' in head
    assert '<h1 class="aa-title"' in head or '<h1 id="agentName" class="aa-title"' in head
    assert "<p>" in head  # the lede


def test_section_titles_share_one_class(client):
    home = client.get("/").get_data(as_text=True)
    about = client.get("/about").get_data(as_text=True)
    assert 'id="todayHeading" class="aa-section-title"' in home
    assert about.count('class="aa-section-title about-h2"') == 6
    assert "about-title" not in about and "today-title" not in _read("css/home-wow.css")


def test_page_stylesheets_do_not_restyle_form_fields_or_the_focus_ring():
    for css_file in sorted((STATIC / "css").glob("*.css")):
        if css_file.name == "main.css":
            continue
        css = css_file.read_text(encoding="utf-8")
        assert not re.search(r"^\.form-(control|select)[^{]*\{", css, re.M), css_file.name
        # the global :focus-visible rule draws this ring; pages may only move its offset, except
        # for a wrapper that shows the ring of the hidden input inside it (:has(...:focus-visible))
        for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
            if "outline: 2px solid" in body and ":has(" not in sel:
                raise AssertionError(f"{css_file.name}: {sel.strip()} repeats the focus ring")
    main = _read("css/main.css")
    assert "outline: 2px solid var(--focus);" in _rule(main, ":focus-visible")
    assert "min-height: 44px;" in _rule(main, ".form-control:not(.form-control-sm),\n.form-select")
    field_focus = _rule(main, ".form-control:focus,\n.form-select:focus")
    assert "outline: 2px solid var(--focus);" in field_focus and "box-shadow: none;" in field_focus


def test_data_tables_share_the_head_and_number_style(client):
    main = _read("css/main.css")
    assert ".aa-table thead th {" in main
    assert "height: 56px;" in _rule(main, ".aa-table tbody th,\n.aa-table tbody td")
    num = _rule(main, ".aa-table .aa-num")
    assert "text-align: right;" in num and "tabular-nums" in num
    assert ".lb-table thead th {" not in _read("css/leaderboard.css")
    about = client.get("/about").get_data(as_text=True)
    assert 'class="table aa-table about-table"' in about
    assert '<td class="aa-num">$0.004</td>' in about
    board = client.get("/leaderboard").get_data(as_text=True)
    assert board.count('class="table aa-table lb-table"') == 2
    assert '"table aa-table lb-table eh-data-table"' in _read("js/elo-history.js")


def test_arena_reference_numbers_are_right_aligned():
    js = _read("js/arena-reference.js")
    assert 'th(board.obsLabel, "lb-num")' in js
    assert js.count('el("td", "lb-num font-mono tabular-nums"') == 3


def test_states_inside_a_panel_are_inset_once():
    main = _read("css/main.css")
    assert "margin: var(--sp-4);" in _rule(main, ".aa-panel .aa-state-error")
    assert ".task-empty" not in _read("css/arena.css")


def test_footer_stacks_on_phones_and_clears_the_arena_bar():
    main = _read("css/main.css")
    phones = main[main.index("/* phones: one fact per line") :]
    assert ".aa-footer-sep {\n    display: none;" in phones[: phones.index("\n}\n")]
    arena = _read("css/arena.css")
    assert "body:has(.arena-bar) {\n    padding-bottom: 76px;" in arena


def test_replay_transport_buttons_keep_the_small_button_height(client):
    css = _read("css/replay.css")
    assert "min-height" not in _rule(css, ".replay-buttons .btn")
    html = client.get(f"/battle/{make_battle(client)}/replay").get_data(as_text=True)
    assert 'class="btn btn-primary btn-sm replay-play"' in html
