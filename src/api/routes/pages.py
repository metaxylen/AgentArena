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


@pages.get("/leaderboard")
def leaderboard():
    return render_template("leaderboard.html")


@pages.get("/agents/<int:agent_id>")
def agent(agent_id):
    """Agent card (T-415): the page reads GET /api/agents/<id>; an unknown id is the 404 page."""
    if not any(a["id"] == agent_id for a in current_app.config["STORE"].agents()):
        abort(404)
    return render_template("agent.html", agent_id=agent_id)


@pages.get("/history")
def history():
    """Battle history (T-417): filters and paging run in the page over GET /api/battles/history."""
    return render_template("history.html")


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
