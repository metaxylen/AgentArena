"""Home page facts line comes from GET /api/stats (T-312-b, T-515)."""


def _home_js(client):
    # a Windows checkout may serve CRLF line endings
    return client.get("/static/js/home.js").get_data(as_text=True).replace("\r\n", "\n")


def test_home_reads_the_facts_from_stats(client):
    js = _home_js(client)
    assert 'api.fetchJson("/api/stats")' in js
    assert 'plural(s.battles, "battle")' in js and 'plural(s.votes, "blind vote")' in js


def test_stats_has_the_two_numbers_the_home_page_shows(client):
    stats = client.get("/api/stats").get_json()["stats"]
    for key in ("battles", "votes"):
        assert isinstance(stats[key], int) and stats[key] >= 0, key
