"""The About page explains the product, the architecture and the scoring (T-312-a)."""

import re


def _about(client):
    resp = client.get("/about")
    assert resp.status_code == 200
    assert resp.mimetype == "text/html"
    return resp.get_data(as_text=True)


def test_about_page_has_every_section(client):
    html = _about(client)
    for heading in (
        "What problem it solves",
        "How a battle works",
        "Architecture",
        "How answers are scored",
        "Tech stack",
        "Team",
    ):
        assert heading in html, heading


def test_about_page_lists_the_five_battle_steps(client):
    html = _about(client)
    steps = re.search(r'<ol class="about-steps"[^>]*>(.*?)</ol>', html, re.S)
    assert steps is not None
    assert steps.group(1).count("<li") == 5


def test_architecture_diagram_is_inline_svg_with_a_text_alternative(client):
    html = _about(client)
    svg = re.search(r"<svg[^>]*class=\"about-diagram\"[^>]*>(.*?)</svg>", html, re.S)
    assert svg is not None
    assert 'role="img"' in svg.group(0) and "<title" in svg.group(1)
    for box in ("Browser", "Flask", "DemoStore", "SSE"):
        assert box in svg.group(1), box


def test_scoring_formula_matches_plan_section_10(client):
    html = _about(client)
    assert "70 &times; correctness + 15 &times; speed + 15 &times; cost" in html
    # the worked example: B wins by 1.5 points, the wrong agent gets 0
    for score in ("92.5", "94.0", "0.0"):
        assert score in html, score


def test_about_page_links_to_the_repository(client):
    assert 'href="https://github.com/metaxylen/AgentArena"' in _about(client)


def test_navbar_links_to_about_and_marks_it_current(client):
    home = client.get("/").get_data(as_text=True)
    assert 'href="/about"' in home
    about = _about(client)
    link = re.search(r'<a class="nav-link active" aria-current="page" href="/about">', about)
    assert link is not None


def test_about_page_has_the_theme_switch(client):
    html = _about(client)
    assert 'id="themeToggle"' in html
    assert "css/about.css" in html
