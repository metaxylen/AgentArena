"""The T-306 smoke script passes against a real HTTP server running a test app."""

import threading

import pytest
from werkzeug.serving import make_server

from scripts import smoke_demo
from src.api import create_app
from src.api.config import TestConfig


@pytest.fixture()
def base_url():
    server = make_server("127.0.0.1", 0, create_app(TestConfig), threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    thread.join()


def test_every_check_passes(base_url):
    results = smoke_demo.run_checks(base_url)
    failed = [(name, detail) for name, passed, detail in results if not passed]
    assert failed == []
    assert len(results) >= 20


def test_main_reports_an_unreachable_server(capsys):
    assert smoke_demo.main(["--base", "http://127.0.0.1:9"]) == 1
    assert "cannot reach" in capsys.readouterr().out


def test_stream_events_parses_sse():
    text = (
        'id: 0\nevent: battle_started\ndata: {"a": 1}\n\n'
        "id: 1\nevent: battle_finished\ndata: {}\n\n"
    )
    assert smoke_demo.stream_events(text) == [
        (0, "battle_started", {"a": 1}),
        (1, "battle_finished", {}),
    ]
