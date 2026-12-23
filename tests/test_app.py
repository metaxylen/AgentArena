"""App factory and configuration (T-101)."""

import pytest

from src.api import create_app
from src.api.config import Config, TestConfig


def test_health_returns_ok(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.get_json() == {"status": "ok"}


def test_test_config_turns_on_testing_and_off_persistence(app):
    assert app.config["TESTING"] is True
    assert app.config["BATTLES_FILE"] is None
    assert app.config["STREAM_TIME_SCALE"] == 0


def test_default_config_has_every_limit_from_plan_section_5():
    app = create_app()
    cfg = app.config
    assert (cfg["MIN_AGENTS"], cfg["MAX_AGENTS"]) == (2, 4)
    assert cfg["MAX_STEPS"] == 8
    assert cfg["AGENT_WALL_TIME_S"] == 90
    assert cfg["MAX_TOKENS_PER_AGENT"] == 20_000
    assert cfg["TOOL_TIMEOUT_S"] == 5
    assert cfg["TOOL_OUTPUT_CHARS"] == 4_000
    assert cfg["BATTLES_PER_SESSION_PER_HOUR"] == 100
    assert cfg["WORKER_THREADS"] == 8
    assert isinstance(cfg["DAILY_BUDGET_USD"], float)


def test_default_config_values():
    app = create_app()
    assert app.config["TESTING"] is False
    assert app.config["BATTLES_FILE"].endswith("battles.json")
    assert app.config["AGENTARENA_MODE"] in ("mock", "live")
    assert app.config["SESSION_COOKIE_HTTPONLY"] is True
    assert app.config["SESSION_COOKIE_SAMESITE"] == "Lax"


def test_override_accepts_a_dict_or_a_config_class():
    assert create_app({"MAX_STEPS": 3}).config["MAX_STEPS"] == 3

    class Small(TestConfig):
        MAX_STEPS = 2

    app = create_app(Small)
    assert app.config["MAX_STEPS"] == 2
    assert app.config["TESTING"] is True


def test_override_keeps_the_defaults_it_does_not_mention():
    app = create_app({"MAX_STEPS": 3})
    assert app.config["MAX_AGENTS"] == Config.MAX_AGENTS


def test_unknown_mode_is_rejected():
    with pytest.raises(ValueError, match="AGENTARENA_MODE"):
        create_app({"AGENTARENA_MODE": "turbo"})


def test_instance_folder_exists(app):
    import os

    assert os.path.isdir(app.instance_path)


def test_each_app_gets_a_fresh_store():
    assert create_app(TestConfig).config["STORE"] is not create_app(TestConfig).config["STORE"]


def test_runner_fixture_runs_cli_commands(runner):
    from flask.cli import routes_command

    result = runner.invoke(routes_command)
    assert result.exit_code == 0
    assert "/api/health" in result.output
