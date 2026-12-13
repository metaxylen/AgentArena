"""HTML pages. /login and /register post to the account API (S-06, S-07) from auth.js."""

from flask import Blueprint, abort, current_app, redirect, render_template, url_for

from .auth import current_user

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


@pages.get("/leaderboard")
def leaderboard():
    return render_template("leaderboard.html")


@pages.get("/tasks")
def tasks():
    return render_template("tasks.html")


@pages.get("/login")
def login():
    if current_user():  # already signed in: nothing to do on this page
        return redirect(url_for("pages.arena"))
    return render_template("login.html")


@pages.get("/register")
def register():
    if current_user():
        return redirect(url_for("pages.arena"))
    return render_template("register.html")


@pages.get("/about")
def about():
    return render_template("about.html")
