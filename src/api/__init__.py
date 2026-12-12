"""AgentArena Flask app (demo mode: in-memory data, scripted battles, no database)."""

import os
import secrets
from collections.abc import Mapping
from pathlib import Path

from flask import Flask, jsonify, render_template, request, session

from . import persistence
from .config import MODES, ROOT, Config
from .demo_store import DemoStore, DemoStoreError

__all__ = ["ROOT", "create_app", "error_response"]


def create_app(config_object=None):
    """Build the app: `Config` first, then `config_object` (a dict or a class) on top."""
    app = Flask(
        __name__,
        instance_relative_config=True,
        template_folder="../frontend/templates",
        static_folder="../frontend/static",
    )
    app.config.from_object(Config)
    if isinstance(config_object, Mapping):
        app.config.update(config_object)
    elif config_object is not None:
        app.config.from_object(config_object)
    if app.config["AGENTARENA_MODE"] not in MODES:
        raise ValueError(
            f"AGENTARENA_MODE must be one of {MODES}, got {app.config['AGENTARENA_MODE']!r}"
        )
    os.makedirs(app.instance_path, exist_ok=True)
    store = DemoStore(
        app.config["DATA_DIR"],
        app.config["STREAM_TIME_SCALE"],
        battles_file=app.config["BATTLES_FILE"],
        battles_per_hour=app.config["BATTLES_PER_SESSION_PER_HOUR"],
    )
    # saved battles survive a restart (T-211); a fresh checkout warm-starts from the T-212 file
    store.load(warm_file=Path(app.config["DATA_DIR"]) / "demo_battles.json")
    app.config["STORE"] = store

    @app.cli.command("demo-reset")
    def demo_reset():
        """Delete the saved battles and votes; the next start begins clean (or warm)."""
        if app.config["BATTLES_FILE"]:
            persistence.delete_battles(app.config["BATTLES_FILE"])
        print("reset")

    from .routes.api import api
    from .routes.pages import pages
    from .routes.stats import stats

    app.register_blueprint(pages)
    app.register_blueprint(api)
    app.register_blueprint(stats)

    @app.before_request
    def visitor_session():
        """Every visitor gets a random id in the signed session cookie (T-208): votes and the
        battle rate limit are per visitor, so a second device gets its own blind vote."""
        if "sid" not in session:
            session["sid"] = secrets.token_hex(8)

    @app.errorhandler(DemoStoreError)
    def store_error(err):
        response = error_response(err.status, err.code, err.message)
        if err.retry_after is not None:
            response[0].headers["Retry-After"] = str(err.retry_after)
        return response

    @app.errorhandler(404)
    def not_found(_err):
        if request.path.startswith("/api/"):
            return error_response(404, "not_found", "That API route does not exist")
        return render_template("404.html"), 404

    return app


def error_response(status, code, message):
    return jsonify({"error": {"code": code, "message": message}}), status
