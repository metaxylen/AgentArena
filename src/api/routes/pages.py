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
    """The header (task, badges, mode) is rendered here so it does not move when battle.js
    takes over; the race itself still comes from the API and the stream."""
    state = current_app.config["STORE"].battle(battle_id)
    if state is None:
        abort(404)
    return render_template("battle.html", battle_id=battle_id, battle=state["battle"])


@pages.get("/battle/<int:battle_id>/replay")
def replay(battle_id):
    """S-04: the finished battle again, at a speed the visitor picks."""
    state = current_app.config["STORE"].battle(battle_id)
    if state is None:
        abort(404)
    return render_template("replay.html", battle_id=battle_id, battle=state["battle"])


@pages.get("/compare")
def compare():
    """Who is better, at what and by how much; ?agents= and ?category= are read in the page."""
    return render_template("compare.html")


@pages.get("/leaderboard")
def leaderboard():
    rows = current_app.config["STORE"].leaderboard("all")
    return render_template("leaderboard.html", unranked=[r for r in rows if r.get("unranked")])


@pages.get("/agents/<int:agent_id>")
def agent(agent_id):
    """Agent card (T-415): the page reads GET /api/agents/<id>; an unknown id is the 404 page."""
    found = next((a for a in current_app.config["STORE"].agents() if a["id"] == agent_id), None)
    if found is None:
        abort(404)
    # R-05: the header (name, model, tags) is rendered here, so it does not grow when the card loads
    return render_template("agent.html", agent_id=agent_id, agent=found)


@pages.get("/history")
def history():
    """Battle history (T-417): filters and paging run in the page over GET /api/battles/history."""
    return render_template("history.html")


@pages.get("/tasks")
def tasks():
    return render_template("tasks.html")


@pages.get("/tasks/new")
def new_task():
    """S-03: a visitor's own task, judge-only."""
    return render_template("task_new.html")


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


@pages.get("/tv")
def tv():
    """S-11: Arena TV, a self-running full-screen loop for a projector (side-by-side battles)."""
    return render_template("tv.html")
