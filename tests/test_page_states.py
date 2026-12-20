"""Loading, empty and error states on every page (T-503).

Pages are plain JS, so these tests read the scripts: every page that calls the API shows a
loading state, an inline error with a retry button instead of only a toast, and an empty state.
"""

from pathlib import Path

import pytest

from tests.demo_helpers import make_client

JS = Path(__file__).resolve().parents[1] / "src" / "frontend" / "static" / "js"
PAGES_WITH_API_CALLS = ["home.js", "tasks.js", "arena.js", "leaderboard.js", "battle.js"]


def script(name):
    return (JS / name).read_text(encoding="utf-8")


def test_main_js_offers_the_three_shared_states():
    main = script("main.js")
    for helper in ("showLoading", "showError", "showEmpty"):
        assert f"{helper}: {helper}" in main
    assert "spinner-border" in main and "Try again" in main


@pytest.mark.parametrize("name", PAGES_WITH_API_CALLS)
def test_every_page_shows_loading_and_an_inline_error_with_retry(name):
    js = script(name)
    assert "showLoading(" in js
    assert "showError(" in js
    assert "Reload the page to try again" not in js


@pytest.mark.parametrize(
    "name", ["home.js", "arena.js", "leaderboard.js", "arena-reference.js", "tasks.js"]
)
def test_lists_have_an_empty_state(name):
    assert "showEmpty(" in script(name)


def test_battle_stream_gives_up_after_ten_seconds_with_a_retry():
    js = script("battle.js")
    assert "CONNECT_TIMEOUT_MS = 10000" in js
    assert "Could not connect" in js


def test_404_page_uses_plain_language():
    html = make_client().get("/battle/9999").get_data(as_text=True)
    assert "live in memory" not in html
    # no developer commands on a page a visitor can reach
    assert "demo-reset" not in html and "flask --app" not in html
    assert "fresh battle" in html


def test_long_tool_output_scrolls_inside_its_card():
    css = (JS.parent / "css" / "battle.css").read_text(encoding="utf-8")
    block = css.split(".step-pre {", 1)[1].split("}", 1)[0]
    assert "overflow-wrap: anywhere" in block
    assert "max-height" in block and "overflow: auto" in block
