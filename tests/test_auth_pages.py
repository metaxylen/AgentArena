"""The login and register pages and the navbar use the real accounts (S-07, on top of S-06)."""

import re

import pytest

from tests.test_accounts import register


def navbar(html):
    return re.search(r'<nav class="navbar.*?</nav>', html, re.S).group(0)


@pytest.mark.parametrize("path", ["/", "/arena", "/tasks", "/leaderboard", "/about"])
def test_an_anonymous_visitor_sees_a_sign_in_link(client, path):
    nav = navbar(client.get(path).get_data(as_text=True))
    assert 'href="/login"' in nav and "Sign in" in nav
    assert 'id="signOut"' not in nav


@pytest.mark.parametrize("path", ["/", "/arena", "/tasks", "/leaderboard", "/about"])
def test_a_signed_in_visitor_sees_their_name_and_a_sign_out_button(client, path):
    register(client, "ada_l")
    nav = navbar(client.get(path).get_data(as_text=True))
    assert re.search(r'class="aa-account-name"[^>]*>.*ada_l', nav, re.S)
    assert '<button type="button" class="nav-link aa-signout" id="signOut"' in nav
    assert 'href="/login"' not in nav


def test_the_account_area_comes_last_in_the_navbar(client):
    register(client, "ada_l")
    nav = navbar(client.get("/").get_data(as_text=True))
    assert nav.rindex("nav-item") == nav.index('nav-item aa-account"')


def test_account_js_is_on_every_page_and_signs_out_with_a_token(client):
    html = client.get("/").get_data(as_text=True)
    assert "js/account.js" in html
    js = client.get("/static/js/account.js").get_data(as_text=True)
    assert "/api/auth/logout" in js and "X-CSRFToken" in js


@pytest.mark.parametrize("path", ["/login", "/register"])
def test_the_forms_redirect_a_signed_in_visitor_to_the_arena(client, path):
    register(client, "ada_l")
    response = client.get(path)
    assert response.status_code == 302
    assert response.headers["Location"].endswith("/arena")


@pytest.mark.parametrize("path", ["/login", "/register"])
def test_the_forms_are_no_longer_demo_only(client, path):
    html = client.get(path).get_data(as_text=True)
    assert "demo only" not in html.lower()
    assert 'role="alert"' not in html  # the form alert is added by auth.js only on an error
    assert 'id="authAlert"' in html


def test_auth_js_posts_to_the_account_api_with_the_csrf_token(client):
    js = client.get("/static/js/auth.js").get_data(as_text=True)
    assert "demo only" not in js
    assert "/api/auth/login" in js and "/api/auth/register" in js
    assert "/api/auth/me" in js and "X-CSRFToken" in js
    assert "csrf_failed" in js  # an expired token is fetched again once


def test_the_navbar_escapes_the_username(app, client):
    with client.session_transaction() as session:
        session["user"] = "<b>x</b>"
    app.config["USERS"]._users["<b>x</b>"] = {"password_hash": "", "created_at": 0}
    nav = navbar(client.get("/").get_data(as_text=True))
    assert "<b>x</b>" not in nav and "&lt;b&gt;x&lt;/b&gt;" in nav
