"""GET /api/stats: the numbers behind the home page facts (T-311, PLAN.md section 8)."""

from flask import Blueprint, current_app, jsonify

stats = Blueprint("stats", __name__, url_prefix="/api")


@stats.get("/stats")
def get_stats():
    return jsonify({"stats": current_app.config["STORE"].stats()})
