"""Demo app: HTML pages and static files."""

import pytest

from tests.demo_helpers import make_battle, make_client


@pytest.fixture()
def client():
    return make_client()


@pytest.mark.parametrize("path", ["/", "/arena", "/tasks", "/leaderboard", "/login", "/register"])
def test_page_returns_html(client, path):
    resp = client.get(path)
    assert resp.status_code == 200
    assert resp.mimetype == "text/html"
    assert b"AgentArena" in resp.data


def test_battle_page_exists_for_a_created_battle(client):
    battle_id = make_battle(client)
    assert client.get(f"/battle/{battle_id}").status_code == 200


def test_battle_page_404_for_unknown_battle(client):
    assert client.get("/battle/9999").status_code == 404


def test_static_files_are_served(client):
    assert client.get("/static/css/main.css").status_code == 200
    assert client.get("/static/js/main.js").status_code == 200
