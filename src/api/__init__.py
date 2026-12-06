"""AgentArena Flask app (demo mode: in-memory data, scripted battles, no database)."""

import os
from collections.abc import Mapping

from flask import Flask, jsonify, render_template, request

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
    app.config["STORE"] = DemoStore(app.config["DATA_DIR"], app.config["STREAM_TIME_SCALE"])

    from .routes.api import api
    from .routes.pages import pages

    app.register_blueprint(pages)
    app.register_blueprint(api)

    @app.errorhandler(DemoStoreError)
    def store_error(err):
        return error_response(err.status, err.code, err.message)

    @app.errorhandler(404)
    def not_found(_err):
        if request.path.startswith("/api/"):
            return error_response(404, "not_found", "That API route does not exist")
        return render_template("404.html"), 404

    return app


def error_response(status, code, message):
    return jsonify({"error": {"code": code, "message": message}}), status
