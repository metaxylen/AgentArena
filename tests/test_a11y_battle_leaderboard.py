"""Battle and leaderboard pass (T-305-b): what a screen reader hears.

The pages are plain JS, so these tests pin the few lines that make the announcements.
"""

from tests.demo_helpers import make_battle


def _js(client, name):
    # a Windows checkout may serve CRLF line endings
    return client.get(f"/static/js/{name}").get_data(as_text=True).replace("\r\n", "\n")


def test_battle_page_has_a_polite_announcer(client):
    html = client.get(f"/battle/{make_battle(client)}").get_data(as_text=True)
    assert 'id="liveAnnouncer"' in html
    assert 'aria-live="polite"' in html


def test_each_finished_agent_is_announced(client):
    js = _js(client, "battle.js")
    finished = js.index('ev.type === "agent_finished") {\n      st.status = "Done"')
    assert 'announce("Agent " + label + " finished in "' in js[finished : finished + 400]


def test_chart_text_alternative_reads_in_ranking_order(client):
    # T-516: the bar chart is gone; the Elo history chart's table is the chart alternative left,
    # and it reads highest Elo first
    js = _js(client, "elo-history.js")
    table = js[js.index("function dataTable") : js.index("/* ---------- sparkline")]
    assert ".sort(function (a, b) { return b.elo - a.elo; })" in table
