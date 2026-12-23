"""AgentArena Flask app (demo mode: in-memory data, scripted battles, no database)."""

import os
import secrets
from collections.abc import Mapping
from pathlib import Path

from flask import Flask, session
from flask_wtf.csrf import CSRFProtect

from . import errors, persistence
from .caching import etag_response
from .compression import gzip_response
from .config import ENGINES, MODES, ROOT, Config
from .demo_store import DemoStore
from .errors import error_response
from .models.user import UserStore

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
    if app.config["ENGINE"] not in ENGINES:
        raise ValueError(f"ENGINE must be one of {ENGINES}, got {app.config['ENGINE']!r}")
    if app.config["ENGINE"] == "real" and app.config.get("BATTLE_RUNNER") is None:
        from src.agents.runner import start_battle

        app.config["BATTLE_RUNNER"] = start_battle
    os.makedirs(app.instance_path, exist_ok=True)
    store = DemoStore(
        app.config["DATA_DIR"],
        app.config["STREAM_TIME_SCALE"],
        battles_file=app.config["BATTLES_FILE"],
        battles_per_hour=app.config["BATTLES_PER_SESSION_PER_HOUR"],
        tasks_per_hour=app.config["TASKS_PER_SESSION_PER_HOUR"],
        engine=app.config["ENGINE"],
        engine_config=app.config,
    )
    # saved battles survive a restart (T-211); a fresh checkout warm-starts from the T-212 file
    store.load(
        warm_file=Path(app.config["DATA_DIR"]) / "demo_battles.json",
        seed_in_memory=app.config["DEMO_HISTORY"],
    )
    app.config["STORE"] = store
    app.config["USERS"] = UserStore(app.config["USERS_FILE"])

    @app.cli.command("demo-reset")
    def demo_reset():
        """Delete the saved battles and votes; the next start begins clean (or warm)."""
        if app.config["BATTLES_FILE"]:
            persistence.delete_battles(app.config["BATTLES_FILE"])
        print("reset")

    from .routes.api import api
    from .routes.auth import auth
    from .routes.pages import pages
    from .routes.stats import stats

    app.register_blueprint(pages)
    app.register_blueprint(api)
    app.register_blueprint(stats)
    app.register_blueprint(auth)

    # CSRF tokens on every unsafe request (S-06). The battle API is exempt: it reads only
    # `application/json` bodies, which a cross-site HTML form cannot send without a CORS
    # preflight, and the session cookie is SameSite=Lax. The account routes keep the check.
    csrf = CSRFProtect(app)
    csrf.exempt(api)
    app.after_request(gzip_response)  # R-05: pages, CSS, JS and JSON go out gzipped
    # S-13: Flask runs these hooks last-registered first, so the tag is taken before gzip
    app.after_request(etag_response)

    @app.context_processor
    def demo_engine():
        """Pages say on screen that the demo is scripted (`_demo_note*.html`)."""
        return {"scripted_demo": store.engine != "real"}

    @app.before_request
    def visitor_session():
        """Every visitor gets a random id in the signed session cookie (T-208): votes and the
        battle rate limit are per visitor, so a second device gets its own blind vote."""
        if "sid" not in session:
            session["sid"] = secrets.token_hex(8)

    errors.register(app)

    return app
