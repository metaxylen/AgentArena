"""HTML pages. The demo has no accounts: /login and /register only show the forms."""

from flask import Blueprint, abort, current_app, render_template

pages = Blueprint("pages", __name__)


@pages.get("/")
def home():
    return render_template("index.html")


@pages.get("/arena")
def arena():
    return render_template("arena.html")


@pages.get("/battle/<int:battle_id>")
def battle(battle_id):
    if current_app.config["STORE"].battle(battle_id) is None:
        abort(404)
    return render_template("battle.html", battle_id=battle_id)


@pages.get("/battle/<int:battle_id>/replay")
def replay(battle_id):
    """S-04: the finished battle again, at a speed the visitor picks."""
    if current_app.config["STORE"].battle(battle_id) is None:
        abort(404)
    return render_template("replay.html", battle_id=battle_id)


@pages.get("/leaderboard")
def leaderboard():
    return render_template("leaderboard.html")


@pages.get("/tasks")
def tasks():
    return render_template("tasks.html")


@pages.get("/login")
def login():
    return render_template("login.html")


@pages.get("/register")
def register():
    return render_template("register.html")


@pages.get("/about")
def about():
    return render_template("about.html")
