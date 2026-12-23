"""Accounts (S-06): register, login and logout under /api/auth, with CSRF tokens.

Accounts are optional. Anonymous visitors still start battles and vote; a signed-in visitor's
battles carry their username (`created_by`). The session keeps the visitor id (`sid`) through
login and logout, so a visitor's votes stay theirs.

Every POST here needs the session's CSRF token in an `X-CSRFToken` header (Flask-WTF);
`GET /api/auth/me` hands it out.
"""

import re

from flask import Blueprint, current_app, jsonify, request, session
from flask_wtf.csrf import generate_csrf

from ..errors import error_response, is_text

auth = Blueprint("auth", __name__, url_prefix="/api/auth")

USERNAME = re.compile(r"[a-z0-9_]{3,30}")
MIN_PASSWORD = 8
MAX_PASSWORD = 128  # hashing cost stays bounded


def users():
    return current_app.config["USERS"]


def current_user():
    """The signed-in username, or None. An account removed from the store signs out."""
    username = session.get("user")
    if username is not None and not users().exists(username):
        session.pop("user", None)
        return None
    return username


def public(username):
    return {"username": username} if username else None


def credentials():
    """(username, password) from the JSON body, or None when either is not a string."""
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return None
    username, password = body.get("username"), body.get("password")
    if not all(isinstance(v, str) and is_text(v) for v in (username, password)):
        return None
    return username.strip().lower(), password


@auth.app_context_processor
def account():
    """`current_user` in every template: the navbar's account area (S-07)."""
    return {"current_user": current_user()}


@auth.get("/me")
def me():
    return jsonify({"user": public(current_user()), "csrf_token": generate_csrf()})


@auth.post("/register")
def register():
    found = credentials()
    if found is None:
        return error_response(400, "bad_request", "username and password must be strings")
    username, password = found
    if not USERNAME.fullmatch(username):
        return error_response(
            400, "bad_request", "Username: 3-30 lowercase letters, digits or underscores"
        )
    if not MIN_PASSWORD <= len(password) <= MAX_PASSWORD or not password.strip():
        return error_response(
            400, "bad_request", f"Password: {MIN_PASSWORD} to {MAX_PASSWORD} characters"
        )
    if not users().create(username, password):
        return error_response(409, "conflict", "That username is taken")
    session["user"] = username
    return jsonify({"user": public(username)}), 201


@auth.post("/login")
def login():
    found = credentials()
    if found is None:
        return error_response(400, "bad_request", "username and password must be strings")
    username, password = found
    if not users().check(username, password):
        return error_response(401, "unauthorized", "Wrong username or password")
    session["user"] = username
    return jsonify({"user": public(username)})


@auth.post("/logout")
def logout():
    session.pop("user", None)
    return jsonify({"user": None})
