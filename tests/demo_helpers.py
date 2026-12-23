"""Shared helpers for the demo app tests (not a conftest.py: that file belongs to T-101)."""

import json

from src.api import create_app
from src.api.config import TestConfig


def make_client():
    """A test client whose SSE stream does not sleep and that never saves to `instance/`."""
    return create_app(TestConfig).test_client()


def make_battle(client, task_id=1, agent_ids=(1, 2, 3)):
    resp = client.post("/api/battles", json={"task_id": task_id, "agent_ids": list(agent_ids)})
    assert resp.status_code == 201
    return resp.get_json()["battle_id"]


def read_stream(client, battle_id, headers=None, query=""):
    resp = client.get(f"/api/battles/{battle_id}/stream{query}", headers=headers or {})
    assert resp.status_code == 200
    assert resp.mimetype == "text/event-stream"
    events = []
    for block in resp.get_data(as_text=True).strip().split("\n\n"):
        fields = dict(line.split(": ", 1) for line in block.split("\n"))
        events.append(
            {"id": int(fields["id"]), "type": fields["event"], "data": json.loads(fields["data"])}
        )
    return events
