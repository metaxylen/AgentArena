"""Every error under /api/ answers the JSON error shape (T-502).

Validation of bodies that tests/test_demo_api.py already covers (agent counts, duplicates,
unknown ids, non-object JSON, boolean ids, odd Last-Event-ID) is not repeated here.
"""

import logging

import pytest

from src.api import create_app
from src.api.config import TestConfig
from tests.demo_helpers import make_battle, make_client, read_stream


@pytest.fixture()
def client():
    return make_client()


def assert_json_error(resp, status, code):
    assert resp.status_code == status
    assert resp.mimetype == "application/json"
    error = resp.get_json()["error"]
    assert error["code"] == code
    assert isinstance(error["message"], str) and error["message"]


# ---------- 405: wrong method on every API route ----------

WRONG_METHODS = [
    ("post", "/api/health"),
    ("delete", "/api/tasks"),
    ("delete", "/api/tasks/1"),
    ("put", "/api/agents"),
    ("post", "/api/leaderboard"),
    ("post", "/api/arena-reference"),
    ("put", "/api/battles"),
    ("delete", "/api/battles/1"),
    ("get", "/api/battles/1/vote"),
    ("get", "/api/battles/1/votes"),
    ("post", "/api/battles/1/stream"),
    ("post", "/api/stats"),
]


@pytest.mark.parametrize("method, path", WRONG_METHODS)
def test_wrong_method_is_405_json(client, method, path):
    resp = getattr(client, method)(path)
    assert_json_error(resp, 405, "method_not_allowed")
    assert resp.headers.get("Allow")


def test_wrong_method_on_a_page_is_not_json(client):
    resp = client.post("/leaderboard")
    assert resp.status_code == 405
    assert resp.mimetype != "application/json"


# ---------- 413: body above MAX_CONTENT_LENGTH ----------


def test_body_above_the_size_limit_is_413_json(client):
    limit = TestConfig.MAX_CONTENT_LENGTH
    assert limit == 16 * 1024
    raw = '{"task_id": 1, "agent_ids": [1, 2], "pad": "' + "x" * limit + '"}'
    resp = client.post("/api/battles", data=raw, content_type="application/json")
    assert_json_error(resp, 413, "too_large")


def test_body_under_the_size_limit_still_works(client):
    raw = '{"task_id": 1, "agent_ids": [1, 2], "pad": "' + "x" * 1000 + '"}'
    resp = client.post("/api/battles", data=raw, content_type="application/json")
    assert resp.status_code == 201


# ---------- 500: a bug inside a route ----------


def test_exception_in_an_api_route_is_500_json_without_traceback(caplog):
    app = create_app({**vars_of(TestConfig), "PROPAGATE_EXCEPTIONS": False})

    @app.get("/api/boom")
    def boom():
        raise RuntimeError("secret detail")

    with caplog.at_level(logging.ERROR):
        resp = app.test_client().get("/api/boom")
    assert_json_error(resp, 500, "server_error")
    body = resp.get_data(as_text=True)
    assert "secret detail" not in body and "Traceback" not in body
    assert any(r.exc_info and "secret detail" in str(r.exc_info[1]) for r in caplog.records)


def test_exception_in_a_page_route_is_not_json():
    app = create_app({**vars_of(TestConfig), "PROPAGATE_EXCEPTIONS": False})

    @app.get("/boom")
    def boom():
        raise RuntimeError("page bug")

    resp = app.test_client().get("/boom")
    assert resp.status_code == 500
    assert resp.mimetype != "application/json"


def vars_of(config_class):
    return {k: getattr(config_class, k) for k in dir(config_class) if k.isupper()}


# ---------- 404 and 400: ids, query strings and bodies ----------


@pytest.mark.parametrize(
    "path",
    [
        "/api/tasks/abc",
        "/api/tasks/1.5",
        "/api/tasks/-1",
        "/api/battles/abc",
        "/api/battles/abc/stream",
        "/api/battles/999999",
        "/api/nope",
    ],
)
def test_bad_ids_and_unknown_routes_are_404_json(client, path):
    assert_json_error(client.get(path), 404, "not_found")


@pytest.mark.parametrize(
    "path",
    ["/api/tasks?category=nope", "/api/leaderboard?category=nope"],
)
def test_unknown_category_is_400_json(client, path):
    assert_json_error(client.get(path), 400, "bad_request")


@pytest.mark.parametrize(
    "body",
    [
        {"task_id": "1", "agent_ids": [1, 2]},
        {"task_id": 1.0, "agent_ids": [1, 2]},
        {"task_id": None, "agent_ids": [1, 2]},
        {"agent_ids": [1, 2]},
        {"task_id": 1, "agent_ids": "1,2"},
        {"task_id": 1, "agent_ids": ["1", "2"]},
        {"task_id": 1, "agent_ids": [1.5, 2]},
        {"task_id": 1, "agent_ids": {"a": 1}},
    ],
)
def test_wrong_types_when_creating_a_battle_are_400_json(client, body):
    assert_json_error(client.post("/api/battles", json=body), 400, "bad_request")


def test_body_that_is_not_json_is_400_json(client):
    resp = client.post("/api/battles", data="task_id=1", content_type="text/plain")
    assert_json_error(resp, 400, "bad_request")


@pytest.mark.parametrize(
    "body",
    [{}, {"participant_id": "1"}, {"participant_id": 1.5}, {"participant_id": [1]}],
)
def test_wrong_vote_bodies_are_400_json(client, body):
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    resp = client.post(f"/api/battles/{battle_id}/votes", json=body)
    assert_json_error(resp, 400, "bad_request")


def test_vote_for_someone_not_in_the_battle_is_an_error(client):
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    resp = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": 999_999})
    assert resp.status_code in (400, 404)
    assert "error" in resp.get_json()


@pytest.mark.parametrize("speed", ["fast", "", "1e999x"])
def test_odd_speed_is_400_json(client, speed):
    battle_id = make_battle(client)
    resp = client.get(f"/api/battles/{battle_id}/stream?speed={speed}")
    assert_json_error(resp, 400, "bad_request")


def test_non_numeric_last_event_id_is_400_json(client):
    battle_id = make_battle(client)
    resp = client.get(f"/api/battles/{battle_id}/stream", headers={"Last-Event-ID": "x"})
    assert_json_error(resp, 400, "bad_request")
