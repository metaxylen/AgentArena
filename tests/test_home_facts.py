"""Home page facts come from GET /api/stats, with the old count as the fallback (T-312-b)."""


def _home_js(client):
    # a Windows checkout may serve CRLF line endings
    return client.get("/static/js/home.js").get_data(as_text=True).replace("\r\n", "\n")


def test_home_reads_the_facts_from_stats(client):
    js = _home_js(client)
    assert 'api.fetchJson("/api/stats")' in js
    assert "renderFacts(body.stats)" in js


def test_home_falls_back_to_counting_the_catalog(client):
    js = _home_js(client)
    fallback = js[js.index('api.fetchJson("/api/stats")') :]
    assert "api.loadTasks(), api.loadAgents()" in fallback
    assert "countFacts(d[0], d[1])" in fallback


def test_stats_has_the_four_numbers_the_home_page_shows(client):
    stats = client.get("/api/stats").get_json()["stats"]
    for key in ("tasks", "categories", "agents", "tools"):
        assert isinstance(stats[key], int) and stats[key] > 0, key
