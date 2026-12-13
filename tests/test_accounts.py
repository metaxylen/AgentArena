"""Real accounts (S-06): register, login, logout, hashed passwords, CSRF, created_by.

Accounts are optional: battles and votes stay open to anonymous visitors, and a signed-in
visitor's battles carry their username in `created_by`.
"""

import json
from pathlib import Path

import pytest
from werkzeug.security import check_password_hash

from src.api import create_app
from src.api.config import Config, TestConfig
from src.api.models.user import UserStore
from tests.demo_helpers import make_battle

PASSWORD = "correct horse battery"


def token(client):
    """The CSRF token of `client`'s session, from GET /api/auth/me."""
    return client.get("/api/auth/me").get_json()["csrf_token"]


def post(client, path, body=None, csrf=True):
    headers = {"X-CSRFToken": token(client)} if csrf else {}
    return client.post(f"/api/auth/{path}", json=body or {}, headers=headers)


def register(client, username="ada_l", password=PASSWORD):
    return post(client, "register", {"username": username, "password": password})


def login(client, username="ada_l", password=PASSWORD):
    return post(client, "login", {"username": username, "password": password})


def me(client):
    return client.get("/api/auth/me").get_json()["user"]


# ---------- register ----------


def test_an_anonymous_visitor_has_no_user_but_gets_a_token(client):
    body = client.get("/api/auth/me").get_json()
    assert body["user"] is None
    assert isinstance(body["csrf_token"], str) and len(body["csrf_token"]) > 20


def test_register_creates_the_account_and_signs_in(client):
    response = register(client)
    assert response.status_code == 201
    assert response.get_json() == {"user": {"username": "ada_l"}}
    assert me(client) == {"username": "ada_l"}


def test_the_username_is_trimmed_and_lowercased(client):
    assert register(client, username="  Ada_L ").get_json()["user"]["username"] == "ada_l"


def test_the_password_is_stored_as_a_salted_hash(app, client):
    register(client, "ada_l")
    register(app.test_client(), "bob_b")
    users = app.config["USERS"]
    ada, bob = users.password_hash("ada_l"), users.password_hash("bob_b")
    assert PASSWORD not in ada
    assert ada != bob  # same password, different salt
    assert check_password_hash(ada, PASSWORD)


@pytest.mark.parametrize(
    "body",
    [
        {"username": "ab", "password": PASSWORD},
        {"username": "a" * 31, "password": PASSWORD},
        {"username": "ada-l", "password": PASSWORD},
        {"username": "ada l", "password": PASSWORD},
        {"username": 7, "password": PASSWORD},
        {"username": "ada_l", "password": "short"},
        {"username": "ada_l", "password": "x" * 129},
        {"username": "ada_l", "password": None},
        {"password": PASSWORD},
    ],
)
def test_register_rejects_a_bad_username_or_password(client, body):
    response = post(client, "register", body)
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "bad_request"
    assert me(client) is None


def test_register_rejects_a_body_that_is_not_an_object(client):
    response = client.post(
        "/api/auth/register", json=["ada_l"], headers={"X-CSRFToken": token(client)}
    )
    assert response.status_code == 400


def test_a_taken_username_is_a_conflict(app, client):
    register(client)
    response = register(app.test_client(), username="ADA_L")
    assert response.status_code == 409
    assert response.get_json()["error"]["code"] == "conflict"


# ---------- login and logout ----------


def test_login_with_the_right_password_signs_in(app):
    register(app.test_client())
    other = app.test_client()
    response = login(other)
    assert response.status_code == 200
    assert response.get_json() == {"user": {"username": "ada_l"}}
    assert me(other) == {"username": "ada_l"}


@pytest.mark.parametrize("username,password", [("ada_l", "wrong password"), ("nobody", PASSWORD)])
def test_a_wrong_password_or_unknown_user_gets_the_same_401(app, username, password):
    register(app.test_client())
    other = app.test_client()
    response = login(other, username, password)
    assert response.status_code == 401
    assert response.get_json()["error"] == {
        "code": "unauthorized",
        "message": "Wrong username or password",
    }
    assert me(other) is None


def test_login_rejects_a_body_without_strings(client):
    assert post(client, "login", {"username": 1, "password": 2}).status_code == 400


def test_logout_signs_out_but_keeps_the_visitor(client):
    register(client)
    with client.session_transaction() as session:
        visitor = session["sid"]
    response = post(client, "logout")
    assert response.status_code == 200
    assert response.get_json() == {"user": None}
    assert me(client) is None
    with client.session_transaction() as session:
        assert session["sid"] == visitor  # anonymous votes stay this visitor's


def test_a_user_deleted_from_the_store_is_signed_out(app, client):
    register(client)
    app.config["USERS"]._users.clear()
    assert me(client) is None


# ---------- CSRF ----------


@pytest.mark.parametrize("path", ["register", "login", "logout"])
def test_auth_posts_without_a_csrf_token_are_refused(client, path):
    response = post(client, path, {"username": "ada_l", "password": PASSWORD}, csrf=False)
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "csrf_failed"


def test_a_token_from_another_session_is_refused(app, client):
    stolen = token(app.test_client())
    response = client.post(
        "/api/auth/login",
        json={"username": "ada_l", "password": PASSWORD},
        headers={"X-CSRFToken": stolen},
    )
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "csrf_failed"


def test_the_json_battle_api_refuses_a_cross_site_form_post(client):
    """The battle API is exempt from the token: it reads only `application/json` bodies, which
    a cross-site HTML form cannot send, and the session cookie is SameSite=Lax."""
    response = client.post("/api/battles", data={"task_id": "1", "agent_ids": "1"})
    assert response.status_code == 400


# ---------- created_by ----------


def test_an_anonymous_battle_has_no_creator(client):
    battle_id = make_battle(client)
    assert client.get(f"/api/battles/{battle_id}").get_json()["battle"]["created_by"] is None


def test_a_signed_in_visitors_battle_carries_their_username(client):
    register(client)
    battle_id = make_battle(client)
    assert client.get(f"/api/battles/{battle_id}").get_json()["battle"]["created_by"] == "ada_l"


def test_created_by_survives_a_restart(tmp_path):
    config = type(
        "Saving",
        (TestConfig,),
        {"BATTLES_FILE": str(tmp_path / "b.json"), "USERS_FILE": str(tmp_path / "u.json")},
    )
    client = create_app(config).test_client()
    register(client)
    battle_id = make_battle(client)
    saved = json.loads((tmp_path / "b.json").read_text())
    assert saved["battles"][-1]["created_by"] == "ada_l"

    restarted = create_app(config).test_client()
    state = restarted.get(f"/api/battles/{battle_id}").get_json()
    assert state["battle"]["created_by"] == "ada_l"
    assert login(restarted).status_code == 200  # the account survived too


# ---------- the users file ----------


def test_the_users_file_holds_hashes_only(tmp_path):
    path = tmp_path / "instance" / "users.json"
    store = UserStore(path)
    store.create("ada_l", PASSWORD)
    data = json.loads(path.read_text())
    assert data["version"] == 1
    assert set(data["users"]["ada_l"]) == {"password_hash", "created_at"}
    assert PASSWORD not in path.read_text()
    assert UserStore(path).check("ada_l", PASSWORD) is True


@pytest.mark.parametrize("content", ["not json", "[]", '{"version": 2, "users": {}}'])
def test_an_unreadable_users_file_starts_empty(tmp_path, caplog, content):
    path = tmp_path / "users.json"
    path.write_text(content)
    assert UserStore(path).exists("ada_l") is False
    assert "Ignoring" in caplog.text


def test_a_failed_save_keeps_the_account_in_memory(tmp_path, caplog):
    blocker = tmp_path / "file"
    blocker.write_text("")
    store = UserStore(blocker / "users.json")  # its folder is a file: the write fails
    store.create("ada_l", PASSWORD)
    assert store.check("ada_l", PASSWORD) is True
    assert "Could not save users" in caplog.text


def test_the_users_file_is_gitignored():
    gitignore = (TestConfig.DATA_DIR.parent / ".gitignore").read_text()
    assert "instance/" in gitignore.splitlines()
    assert TestConfig.USERS_FILE is None
    assert Path(Config.USERS_FILE).parts[-2:] == ("instance", "users.json")


def test_a_page_form_without_a_token_keeps_flasks_html_400():
    """No page posts a form today; one that does gets the CSRF check and an HTML error."""
    app = create_app(TestConfig)
    app.add_url_rule("/form", "form", lambda: "ok", methods=["POST"])
    response = app.test_client().post("/form", data={"x": "1"})
    assert response.status_code == 400
    assert response.mimetype == "text/html"
