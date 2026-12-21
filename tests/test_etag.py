"""ETag and 304 Not Modified on the shared read-only JSON routes (S-13)."""

import pytest

from src.api.caching import ENDPOINTS

TAGGED = [
    "/api/tasks",
    "/api/tasks/1",
    "/api/agents",
    "/api/leaderboard?category=math&rank_by=bt",
    "/api/leaderboard/matrix",
    "/api/arena-reference",
    "/api/stats",
]


@pytest.mark.parametrize("url", TAGGED)
def test_a_repeat_request_with_the_tag_gets_a_bodyless_304(client, url):
    first = client.get(url)
    assert first.status_code == 200
    tag = first.headers["ETag"]
    assert tag.startswith('W/"') and first.headers["Cache-Control"] == "no-cache"
    again = client.get(url, headers={"If-None-Match": tag})
    assert again.status_code == 304
    assert again.get_data() == b""
    assert again.headers["ETag"] == tag


def test_every_listed_endpoint_is_covered(app):
    with app.test_request_context():
        endpoints = {app.url_map.bind("").match(url.split("?")[0])[0] for url in TAGGED}
    assert endpoints == ENDPOINTS


def test_a_stale_tag_gets_the_full_body(client):
    response = client.get("/api/leaderboard", headers={"If-None-Match": 'W/"old"'})
    assert response.status_code == 200 and response.get_json()["rows"]


@pytest.mark.parametrize(
    "url",
    [
        "/api/battles",
        "/api/battles/history",
        "/api/leaderboard/history",
        "/api/agents/1",
        "/api/health",
    ],
)
def test_visitor_dependent_routes_carry_no_tag(client, url):
    response = client.get(url)
    assert response.status_code == 200
    assert "ETag" not in response.headers


def test_errors_carry_no_tag(client):
    response = client.get("/api/leaderboard?category=nope")
    assert response.status_code == 400 and "ETag" not in response.headers
