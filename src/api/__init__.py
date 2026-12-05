"""AgentArena Flask app (demo mode: in-memory data, scripted battles, no database)."""

import os
from pathlib import Path

from flask import Flask, jsonify, render_template, request

from .demo_store import DemoStore, DemoStoreError

ROOT = Path(__file__).resolve().parents[2]


def create_app(config=None):
    app = Flask(
        __name__,
        template_folder="../frontend/templates",
        static_folder="../frontend/static",
    )
    app.config.update(
        SECRET_KEY=os.environ.get("SECRET_KEY", "dev-only-not-a-secret"),
        DATA_DIR=ROOT / "data",
        # real milliseconds the stream waits per millisecond of agent time; 0 = no waiting (tests)
        STREAM_TIME_SCALE=2.2,
    )
    app.config.update(config or {})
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
